//! Exact base-unit arithmetic. These are executable experiments, not proof kernels.
//! Keep both arguments and results as integers across the WebAssembly boundary.
const DENOM: u128 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rounding {
    Down,
    Up,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shares {
    pub creator: u64,
    pub treasury: u64,
}

pub fn split(total: u64, bps: u32, rounding: Rounding) -> Option<Shares> {
    if u128::from(bps) > DENOM {
        return None;
    }
    let raw = u128::from(total) * u128::from(bps);
    let creator = match rounding {
        Rounding::Down => raw / DENOM,
        Rounding::Up => raw.div_ceil(DENOM),
    };
    let creator = u64::try_from(creator).ok()?;
    Some(Shares {
        creator,
        treasury: total.checked_sub(creator)?,
    })
}

#[no_mangle]
pub extern "C" fn creator(total: u64, bps: u32, round_up: u32) -> u64 {
    let rounding = if round_up == 0 {
        Rounding::Down
    } else {
        Rounding::Up
    };
    split(total, bps, rounding).map_or(0, |s| s.creator)
}

/// Search for the first disagreement between two rounding conventions.
#[no_mangle]
pub extern "C" fn first_mismatch(bps: u32, start: u64, span: u32) -> u32 {
    if u128::from(bps) > DENOM {
        return 0;
    }
    for offset in 0..span.min(65_536) {
        let Some(total) = start.checked_add(offset as u64) else {
            break;
        };
        if split(total, bps, Rounding::Down) != split(total, bps, Rounding::Up) {
            return offset + 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn budget_ok(spent: u64, fill: u64, cap: u64) -> u32 {
    u32::from(spent.checked_add(fill).is_some_and(|sum| sum <= cap))
}

#[no_mangle]
pub extern "C" fn release_ok(start: u64, delay: u64, now: u64) -> u32 {
    u32::from(start.checked_add(delay).is_some_and(|unlock| now >= unlock))
}

/// 0 = counterexample, 1 = preserved, 2 = cannot represent the next reserves.
#[no_mangle]
pub extern "C" fn deposit(x: u64, y: u64, dx: u64, dy: u64) -> u32 {
    match (x.checked_add(dx), y.checked_add(dy)) {
        (Some(a), Some(b)) => {
            u32::from(u128::from(a) * u128::from(b) >= u128::from(x) * u128::from(y))
        }
        _ => 2,
    }
}

/// Constant-product swap with a fee retained by the input reserve. Round output down.
/// Rust's checked arithmetic rejects invalid states, including a final overflowing reserve.
pub fn quote(x: u64, y: u64, amount: u64, fee: u32) -> Option<u64> {
    if x == 0 || y == 0 || u128::from(fee) >= DENOM {
        return None;
    }
    x.checked_add(amount)?;
    let net = split(amount, 10_000 - fee, Rounding::Down)?.creator;
    let dy = u128::from(y) * u128::from(net) / (u128::from(x) + u128::from(net));
    u64::try_from(dy).ok()
}

#[no_mangle]
pub extern "C" fn swap_output(x: u64, y: u64, amount: u64, fee: u32) -> u64 {
    // Valid output is strictly less than y, so MAX is an unambiguous error.
    quote(x, y, amount, fee).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_rates_conserve() {
        for total in [0, 1, 101, 10000, 20001, u64::MAX] {
            for bps in 0..=10000 {
                let down = split(total, bps, Rounding::Down).unwrap();
                let up = split(total, bps, Rounding::Up).unwrap();
                assert_eq!(down.creator + down.treasury, total);
                assert_eq!(up.creator + up.treasury, total);
                assert!(up.creator - down.creator <= 1);
            }
        }
        assert!(split(100, 10_001, Rounding::Down).is_none());
    }
    #[test]
    fn disagreement_is_reproducible() {
        assert_eq!(creator(101, 5000, 0), 50);
        assert_eq!(creator(101, 5000, 1), 51);
        assert_eq!(first_mismatch(5000, 100, 5), 2);
        assert_eq!(first_mismatch(10000, 0, 10000), 0);
    }
    #[test]
    fn thresholds_and_overflow() {
        assert_eq!(budget_ok(99, 1, 100), 1);
        assert_eq!(budget_ok(u64::MAX, 1, u64::MAX), 0);
        assert_eq!(release_ok(10, 20, 29), 0);
        assert_eq!(release_ok(10, 20, 30), 1);
        assert_eq!(release_ok(u64::MAX, 1, 1), 0);
        assert_eq!(deposit(u64::MAX, 1, 1, 0), 2);
        assert_eq!(deposit(0, 0, 1, 1), 1);
    }
    #[test]
    fn pool_product_never_falls_on_grid() {
        assert!(quote(0, 2, 1, 0).is_none());
        assert!(quote(1, 2, u64::MAX, 0).is_none());
        for x in 1..=36u64 {
            for y in 1..=48u64 {
                for dx in 0..=200u64 {
                    let out = quote(x, y, dx, 30).unwrap();
                    assert!(out < y && (x + dx) * (y - out) >= x * y);
                }
            }
        }
    }
}
