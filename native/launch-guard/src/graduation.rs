// Two supply tiers, each with 401 whole-SOL targets. Keep the instruction at
// three bytes so that the longest supported token profile still fits in a packet.
const ROUNDING: &[u8; 802 * 3] = include_bytes!("rounding.bin");

fn index(args: &[u8]) -> Option<usize> {
    let id = u16::from_be_bytes([args[0], args[1]]);
    if !(0x2000..0x2000 + 802).contains(&id) {
        return None;
    }
    Some((id - 0x2000) as usize)
}

fn row(i: usize) -> u64 {
    let j = i * 3;
    u32::from_le_bytes([ROUNDING[j], ROUNDING[j + 1], ROUNDING[j + 2], 0]) as u64
}

// The migration allocation includes DAMM v2's integer rounding at the endpoints.
pub fn profile(args: &[u8]) -> Option<(u64, u64, u64, u64)> {
    let i = index(args)?;
    let supply = if i < 401 {
        1_000_000_000_000
    } else {
        1_000_000_000_000_000
    };
    let threshold = (100 + (i % 401) as u64) * 1_000_000_000;
    let migration = supply / 4 + (row(i) >> 2) - 64;
    Some((supply, threshold, supply - migration, migration))
}

// Compare nonnegative products as (high 128 bits, low 64 bits). The caller
// bounds every product to < 2^181 and each operand to < 2^116.
#[inline(never)]
fn product(a: u128, b: u128) -> (u128, u64) {
    let (ah, al) = (a >> 64, a as u64 as u128);
    let (bh, bl) = (b >> 64, b as u64 as u128);
    let lo = al * bl;
    ((ah * bh << 64) + ah * bl + al * bh + (lo >> 64), lo as u64)
}

fn wide(c: &[u8], offset: usize) -> u128 {
    u128::from_le_bytes(c[offset..offset + 16].try_into().unwrap())
}

pub fn curve(
    c: &[u8],
    args: &[u8],
    supply: u64,
    threshold: u64,
    sale: u64,
) -> Option<(u128, u128, u128)> {
    let start = wide(c, 392);
    let end = wide(c, 408);
    let liquidity = wide(c, 424);
    if start == 0 || start >= end || end >= 1 << 65 || end < 4 || liquidity >= 1 << 110 {
        return None;
    }
    // q = reserve * 2^128. Recover the exact integer square root from
    // the SDK's rounded Q64 price, then verify both bounds without division.
    let q = ((threshold as u128) << 64, 0u64);
    let root = end + 1 - (row(index(args)?) & 3) as u128;
    let base = (supply / 4) as u128;
    if product(root * base, root) > q || product((root + 1) * base, root + 1) <= q {
        return None;
    }
    let divisor = sale as u128 * end;
    let numerator = product(divisor, start);
    if numerator > q || product(divisor, start + 1) <= q {
        return None;
    }
    let span = end - start;
    if product(span, liquidity) > numerator || product(span, liquidity + 1) <= numerator {
        return None;
    }
    Some((start, end, liquidity))
}
