#![no_std]
//! Encode a final settlement instruction for a matching policy.
//! Pass the signer, debit, credit, input mint, output mint and classic SPL program in this order.
//! Verify the deployed binary and the two starting balances before signing.
pub fn settle(before_in: u64, before_out: u64, quote: u64, bps: u64, cap: u64) -> Option<[u8; 73]> {
    if quote == 0 || quote > cap || bps >= 10000 {
        return None;
    }
    let (q, r) = (quote / 10000, quote % 10000);
    let (w, s) = (r * bps / 10000, r * bps % 10000);
    let discount = q * bps + w;
    let mut data = [0u8; 73];
    data[0] = 5;
    for (word, value) in data[1..].chunks_exact_mut(8).zip([
        before_in,
        before_out,
        quote,
        discount,
        quote - discount,
        q,
        r,
        w,
        s,
    ]) {
        word.copy_from_slice(&value.to_le_bytes());
    }
    Some(data)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounds() {
        assert_eq!(settle(0, 0, 1, 10000, 1), None);
        assert_eq!(settle(0, 0, 2, 20, 1), None);
        assert!(settle(1, 0, u64::MAX, 9999, u64::MAX).is_some());
    }
    #[test]
    fn words() {
        let data = settle(123, 5, 10001, 50, 10001).unwrap();
        assert_eq!(data[0], 5);
        for (word, expected) in data[1..]
            .chunks_exact(8)
            .zip([123u64, 5, 10001, 50, 9951, 1, 1, 0, 50])
        {
            assert_eq!(word, expected.to_le_bytes());
        }
    }
}

/// Encode both checks for an exact-input v2 guard. Use the same six accounts
/// and place the corresponding venue instruction between the two checks.
pub fn execution(
    before_in: u64,
    before_out: u64,
    amount: u64,
    quote: u64,
    bps: u64,
) -> Option<([u8; 17], [u8; 73])> {
    if amount == 0 || amount > before_in || before_out.checked_add(quote).is_none() {
        return None;
    }
    let end = settle(before_in, before_out, quote, bps, amount.max(quote))?;
    let mut start = [0u8; 17];
    start.copy_from_slice(&end[..17]);
    start[0] = 6;
    Some((start, end))
}
#[cfg(test)]
mod execution_tests {
    use super::*;
    #[test]
    fn different_units() {
        let (start, end) = execution(10000002, 0, 10000000, 4555801935, 50).unwrap();
        assert_eq!(start[0], 6);
        assert_eq!(end[0], 5);
        assert_eq!(start[1..], end[1..17]);
        assert_eq!(end[33..41], 4533022926u64.to_le_bytes());
        assert!(execution(1, 0, 2, 10, 50).is_none());
        assert!(execution(2, u64::MAX, 2, 1, 50).is_none());
        assert!(execution(10, 0, 0, 1, 0).is_none());
    }
}
