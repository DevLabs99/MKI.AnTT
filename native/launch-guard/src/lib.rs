#![no_std]
// Postconditions for an atomic DBC launch. No custody, CPI or mutable program state.
use pinocchio::{
    error::ProgramError, sysvars::instructions::Instructions, AccountView, Address, ProgramResult,
};
pinocchio::program_entrypoint!(process, 6);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();
#[used]
#[no_mangle]
pub static MODELS: [u8; 32] = *include_bytes!(concat!(env!("OUT_DIR"), "/models.bin"));
const DBC: Address = Address::from_str_const("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
const SPL: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const WSOL: Address = Address::from_str_const("So11111111111111111111111111111111111111112");
const CU: Address = Address::from_str_const("ComputeBudget111111111111111111111111111111");

#[cfg(feature = "graduation")]
mod graduation;

// Profiles observed in LiteSVM with the pinned Meteora program. The test matrix
// independently regenerates all eight from SDK v3 and executes each on the VM.
// Supply, threshold, starting sqrt price, end sqrt price, liquidity, sale, migration.
#[cfg(not(feature = "graduation"))]
type Shape = (u64, u64, u128, u128, u128, u64, u64);
#[cfg(not(feature = "graduation"))]
const SHAPES: [Shape; 8] = [
    (
        1000000000000,
        10000000,
        38889151602004441,
        116667453374270317,
        43750295283803184379947048421,
        749999990796,
        250000009204,
    ),
    (
        1000000000000,
        100000000,
        122978294301886126,
        368934881474191032,
        138350580821221765017963310503,
        749999997090,
        250000002910,
    ),
    (
        1000000000000,
        1000000000,
        388891511723052413,
        1166674533742703177,
        437502950420973827038448702043,
        749999999083,
        250000000917,
    ),
    (
        1000000000000,
        10000000000,
        1229782938706422404,
        3689348814741910323,
        1383505805786470786979010081215,
        749999999720,
        250000000280,
    ),
    (
        1000000000000000,
        10000000,
        1229783415475583,
        3689348814741910,
        1383506073969175555582894924707,
        749999708955898,
        250000291044102,
    ),
    (
        1000000000000000,
        100000000,
        3888915589703280,
        11666745337427031,
        4375029769975680332616670048052,
        749999907963880,
        250000092036120,
    ),
    (
        1000000000000000,
        1000000000,
        12297829859698766,
        36893488147419103,
        13835058323721642278610786171758,
        749999970895735,
        250000029104265,
    ),
    (
        1000000000000000,
        10000000000,
        38889151601965292,
        116667453374270317,
        43750295283781162406906526688341,
        749999990796755,
        250000009203245,
    ),
];
const BAD: ProgramError = ProgramError::Custom(8100);
const ORDER: ProgramError = ProgramError::Custom(8101);
const ACC: ProgramError = ProgramError::Custom(8102);
const CURVE: ProgramError = ProgramError::Custom(8103);
const LOCK: ProgramError = ProgramError::Custom(8104);
const SPLIT: ProgramError = ProgramError::Custom(8105);
fn word(bytes: &[u8], off: usize) -> u64 {
    u64::from_le_bytes(bytes[off..off + 8].try_into().unwrap())
}
fn process(id: &Address, a: &mut [AccountView], args: &[u8]) -> ProgramResult {
    // SAFETY: runtime returns the current invocation depth without taking pointers.
    if unsafe { pinocchio::syscalls::sol_get_stack_height() } != 1
        || a.len() != 6
        || args.len() != if cfg!(feature = "graduation") { 7 } else { 3 }
        || (!cfg!(feature = "graduation") && args[0] != 1)
        || args[2] > 100
    {
        return Err(BAD);
    }
    #[cfg(not(feature = "graduation"))]
    let &(supply, threshold, start, end, liquidity, sale, migration) =
        SHAPES.get(args[1] as usize).ok_or(BAD)?;
    #[cfg(feature = "graduation")]
    let (supply, threshold, sale, migration) = graduation::profile(args).ok_or(BAD)?;
    let [payer, config, pool, mint, partner, ixs] = a else {
        return Err(ACC);
    };
    if !payer.is_signer()
        || !config.is_signer()
        || !mint.is_signer()
        || !config.owned_by(&DBC)
        || !pool.owned_by(&DBC)
        || !mint.owned_by(&SPL)
    {
        return Err(ACC);
    }
    let sys = Instructions::try_from(&*ixs)?;
    let n = sys.num_instructions();
    if !(3..=5).contains(&n)
        || sys.load_current_index() as usize != n - 1
        || sys.load_instruction_at(n - 1)?.get_program_id() != id
    {
        return Err(ORDER);
    }
    for i in 0..n - 3 {
        if sys.load_instruction_at(i)?.get_program_id() != &CU {
            return Err(ORDER);
        }
    }
    let create = sys.load_instruction_at(n - 3)?;
    let init = sys.load_instruction_at(n - 2)?;
    if create.get_program_id() != &DBC
        || init.get_program_id() != &DBC
        || !create
            .get_instruction_data()
            .starts_with(&[9, 202, 24, 203, 143, 212, 252, 81])
        || !init
            .get_instruction_data()
            .starts_with(&[140, 85, 215, 176, 102, 54, 104, 79])
        || create.get_instruction_account_at(0)?.key != *config.address()
        || create.get_instruction_account_at(4)?.key != *payer.address()
        || init.get_instruction_account_at(0)?.key != *config.address()
        || init.get_instruction_account_at(2)?.key != *payer.address()
        || init.get_instruction_account_at(3)?.key != *mint.address()
        || init.get_instruction_account_at(5)?.key != *pool.address()
        || init.get_instruction_account_at(10)?.key != *payer.address()
    {
        return Err(ORDER);
    }
    let c = config.try_borrow()?;
    let p = pool.try_borrow()?;
    let m = mint.try_borrow()?;
    if c.len() != 1048 || p.len() != 424 || m.len() != 82 {
        return Err(ACC);
    }
    #[cfg(feature = "graduation")]
    let (start, end, liquidity) =
        graduation::curve(&c, args, supply, threshold, sale).ok_or(CURVE)?;
    if c[..8] != [26, 108, 14, 123, 116, 230, 129, 43]
        || p[..8] != [213, 224, 5, 209, 98, 69, 119, 92]
        || &c[8..40] != WSOL.as_ref()
        || &c[40..72] != partner.address().as_ref()
        || &c[72..104] != payer.address().as_ref()
        || &p[72..104] != config.address().as_ref()
        || &p[104..136] != payer.address().as_ref()
        || &p[136..168] != mint.address().as_ref()
        || m[..4] != [0; 4]
        || m[44] != 6
        || m[45] != 1
        || m[46..50] != [0; 4]
        || word(&m, 36) != supply
        || word(&p, 232) != supply
        || word(&p, 240) != 0
        || p[280..296] != start.to_le_bytes()
    {
        return Err(ACC);
    }
    // V1 retains its 100 bps preset. Whole-SOL launches commit to two independent
    // fee rates and the customizable DAMM configuration. No fee scheduler,
    // dynamic or compounding fees. All migrated liquidity remains locked.
    #[cfg(not(feature = "graduation"))]
    let mode = 2u8;
    #[cfg(not(feature = "graduation"))]
    if word(&c, 104) != 10_000_000 || c[112..233].iter().any(|&v| v != 0) || c[245] != args[2] {
        return Err(SPLIT);
    }
    #[cfg(feature = "graduation")]
    let (curve_fee, pool_fee, mode) = {
        let curve = u16::from_le_bytes([args[3], args[4]]);
        let pool = u16::from_le_bytes([args[5], args[6]]);
        if !(25..=375).contains(&curve) || !(10..=375).contains(&pool) {
            return Err(SPLIT);
        }
        (curve, pool, 6u8)
    };
    #[cfg(feature = "graduation")]
    if word(&c, 104) != curve_fee as u64 * 100_000
        || c[112..233].iter().any(|&v| v != 0)
        || c[245] != args[2]
        || word(&c, 360) != (pool_fee as u64) << 16
    {
        return Err(SPLIT);
    }
    if c[233..245] != [1, 1, 6, 1, 0, 0, 0, 0, 100, 0, mode, 1] || c[246] != 1 || c[247..256] != [0; 9]
    {
        return Err(LOCK);
    }
    if word(&c, 256) != sale
        || word(&c, 264) != threshold
        || word(&c, 272) != migration
        || c[280..296] != end.to_le_bytes()
        || c[296..344] != [0; 48]
        || word(&c, 344) != supply
        || word(&c, 352) != supply
        || if cfg!(feature = "graduation") {
            c[368..392] != [0; 24]
        } else {
            c[360..392] != [0; 32]
        }
        || c[392..408] != start.to_le_bytes()
        || c[408..424] != end.to_le_bytes()
        || c[424..440] != liquidity.to_le_bytes()
        || c[440..].iter().any(|&v| v != 0)
    {
        return Err(CURVE);
    }
    Ok(())
}
