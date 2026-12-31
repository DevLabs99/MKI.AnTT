#![no_std]
// Postconditions for an atomic DBC launch. No custody, CPI or mutable program state.
use pinocchio::{
    error::ProgramError, sysvars::instructions::Instructions, AccountView, Address, ProgramResult,
};
pinocchio::program_entrypoint!(process, 7);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();
#[used]
#[no_mangle]
pub static MODELS: [u8; 32] = *include_bytes!(concat!(env!("OUT_DIR"), "/models.bin"));
const DBC: Address = Address::from_str_const("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
const SPL: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const WSOL: Address = Address::from_str_const("So11111111111111111111111111111111111111112");
const CU: Address = Address::from_str_const("ComputeBudget111111111111111111111111111111");

const BAD: ProgramError = ProgramError::Custom(8100);
const ORDER: ProgramError = ProgramError::Custom(8101);
const ACC: ProgramError = ProgramError::Custom(8102);
const CURVE: ProgramError = ProgramError::Custom(8103);
const LOCK: ProgramError = ProgramError::Custom(8104);
const SPLIT: ProgramError = ProgramError::Custom(8105);
fn word(bytes: &[u8], off: usize) -> u64 {
    u64::from_le_bytes(bytes[off..off + 8].try_into().unwrap())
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

const SYSTEM: Address = Address::from_str_const("11111111111111111111111111111111");
const ATA: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

fn process(id: &Address, a: &mut [AccountView], args: &[u8]) -> ProgramResult {
    let buy = args.len() == 8 && args[7] == 1;
    // SAFETY: runtime returns the current invocation depth without taking pointers.
    if unsafe { pinocchio::syscalls::sol_get_stack_height() } != 1
        || (args.len() != 7 && !buy)
        || a.len() != if buy { 7 } else { 6 }
        || args[2] > 100
    {
        return Err(BAD);
    }
    let id_code = u16::from_be_bytes([args[0], args[1]]);
    if !(0x3000..0x3000 + 802).contains(&id_code) {
        return Err(BAD);
    }
    let index = id_code - 0x3000;
    let supply: u64 = if index < 401 {
        1_000_000_000_000
    } else {
        1_000_000_000_000_000
    };
    let threshold = (100 + u64::from(index % 401)) * 1_000_000_000;
    let [payer, config, pool, mint, partner, ixs, rest @ ..] = &*a else {
        return Err(ACC);
    };
    if !payer.is_signer()
        || !mint.is_signer()
        || (!buy && !config.is_signer())
        || !config.owned_by(&DBC)
        || !pool.owned_by(&DBC)
        || !mint.owned_by(&SPL)
    {
        return Err(ACC);
    }
    // The final three base58 digits MKi have value 68365 in radix 58.
    let mut suffix = 0u32;
    for octet in mint.address().as_ref() {
        suffix = (suffix * 256 + *octet as u32) % 195112;
    }
    if suffix != 68365 {
        return Err(ACC);
    }
    let sys = Instructions::try_from(ixs)?;
    let n = sys.num_instructions();
    if n != if buy { 8 } else { 4 }
        || sys.load_current_index() as usize != n - 1
        || sys.load_instruction_at(n - 1)?.get_program_id() != id
        || sys.load_instruction_at(0)?.get_program_id() != &CU
    {
        return Err(ORDER);
    }
    if !buy {
        let create = sys.load_instruction_at(1)?;
        if create.get_program_id() != &DBC
            || !create
                .get_instruction_data()
                .starts_with(&[9, 202, 24, 203, 143, 212, 252, 81])
            || create.get_instruction_account_at(0)?.key != *config.address()
            || create.get_instruction_account_at(4)?.key != *payer.address()
        {
            return Err(ORDER);
        }
    }
    let init = sys.load_instruction_at(if buy { 1 } else { 2 })?;
    if init.get_program_id() != &DBC
        || !init
            .get_instruction_data()
            .starts_with(&[140, 85, 215, 176, 102, 54, 104, 79])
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
    let start = wide(&c, 392);
    let end = wide(&c, 408);
    let liquidity = wide(&c, 424);
    let sale = word(&c, 256);
    let migration = word(&c, 272);
    if sale == 0
        || sale >= supply
        || migration != supply - sale
        || start == 0
        || start >= end
        || end >= 1 << 66
        || liquidity >= 1 << 110
    {
        return Err(CURVE);
    }
    // The opening FDV in lamports must round to 30 SOL. Use both halves of
    // each product. Bounds above keep the intermediate products below 2^182.
    let cap = product(start * supply as u128, start);
    let center = 30_000_000_000u128 << 64;
    if cap < (center - (1u128 << 63), 0) || cap >= (center + (1u128 << 63), 0) {
        return Err(CURVE);
    }
    let divisor = sale as u128 * end;
    let numerator = product(divisor, start);
    let q = ((threshold as u128) << 64, 0u64);
    let span = end - start;
    if numerator > q
        || product(divisor, start + 1) <= q
        || product(span, liquidity) > numerator
        || product(span, liquidity + 1) <= numerator
    {
        return Err(CURVE);
    }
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
    {
        return Err(ACC);
    }
    let curve_fee = u16::from_le_bytes([args[3], args[4]]);
    let pool_fee = u16::from_le_bytes([args[5], args[6]]);
    let mode = 6u8;
    if !(25..=375).contains(&curve_fee) || !(10..=375).contains(&pool_fee) {
        return Err(SPLIT);
    }
    if word(&c, 104) != curve_fee as u64 * 100_000
        || c[112..233].iter().any(|&v| v != 0)
        || c[245] != args[2]
        || word(&c, 360) != (pool_fee as u64) << 16
    {
        return Err(SPLIT);
    }
    if c[233..245] != [1, 1, 6, 1, 0, 0, 0, 0, 100, 0, mode, 1]
        || c[246] != 1
        || c[247..256] != [0; 9]
    {
        return Err(LOCK);
    }
    if word(&c, 264) != threshold
        || c[280..296] != end.to_le_bytes()
        || c[296..344] != [0; 48]
        || word(&c, 344) != supply
        || word(&c, 352) != supply
        || c[368..392] != [0; 24]
        || c[440..].iter().any(|&v| v != 0)
    {
        return Err(CURVE);
    }
    if !buy {
        if word(&p, 232) != supply || word(&p, 240) != 0 || wide(&p, 280) != start {
            return Err(ACC);
        }
        return Ok(());
    }
    // No intervening trade. One newly initialized pool, creator ATA,
    // temporary WSOL, a single exact-input DBC buy and a refund to the payer.
    let output = &rest[0];
    let ata = sys.load_instruction_at(2)?;
    let fund = sys.load_instruction_at(3)?;
    let wrap = sys.load_instruction_at(4)?;
    let swap = sys.load_instruction_at(5)?;
    let close = sys.load_instruction_at(6)?;
    let wsol = swap.get_instruction_account_at(3)?.key;
    let data = swap.get_instruction_data();
    let funds = fund.get_instruction_data();
    if ata.get_program_id() != &ATA
        || ata.get_instruction_data() != [1]
        || ata.get_instruction_account_at(1)?.key != *output.address()
        || ata.get_instruction_account_at(2)?.key != *payer.address()
        || ata.get_instruction_account_at(3)?.key != *mint.address()
        || fund.get_program_id() != &SYSTEM
        || funds.len() != 108
        || funds[..4] != [3, 0, 0, 0]
        || fund.get_instruction_account_at(0)?.key != *payer.address()
        || fund.get_instruction_account_at(1)?.key != wsol
        || wrap.get_program_id() != &SPL
        || wrap.get_instruction_account_at(0)?.key != wsol
        || wrap.get_instruction_account_at(1)?.key != WSOL
        || wrap.get_instruction_data().first() != Some(&18)
        || swap.get_program_id() != &DBC
        || data.len() != 25
        || data[..8] != [65, 75, 63, 76, 235, 91, 91, 136]
        || data[24] != 0
        || swap.get_instruction_account_at(1)?.key != *config.address()
        || swap.get_instruction_account_at(2)?.key != *pool.address()
        || swap.get_instruction_account_at(4)?.key != *output.address()
        || swap.get_instruction_account_at(9)?.key != *payer.address()
        || swap.get_instruction_account_at(12)?.key != DBC
        || close.get_program_id() != &SPL
        || close.get_instruction_data() != [9]
        || close.get_instruction_account_at(0)?.key != wsol
        || close.get_instruction_account_at(1)?.key != *payer.address()
        || close.get_instruction_account_at(2)?.key != *payer.address()
        || !output.owned_by(&SPL)
    {
        return Err(ORDER);
    }
    let amount = word(data, 8);
    let min_out = word(data, 16);
    let deposit = word(funds, 60);
    if amount == 0
        || amount > threshold
        || min_out == 0
        || deposit <= amount
        || deposit - amount > 2_500_000
    {
        return Err(BAD);
    }
    let fee = (amount * curve_fee as u64 + 9999) / 10_000;
    let t = output.try_borrow()?;
    if t.len() != 165
        || t[108] != 1
        || &t[..32] != mint.address().as_ref()
        || &t[32..64] != payer.address().as_ref()
    {
        return Err(ACC);
    }
    let received = word(&t, 64);
    if received != min_out
        || received >= supply
        || word(&p, 232) != supply - received
        || amount <= fee
        || word(&p, 240) != amount - fee
        || wide(&p, 280) <= start
    {
        return Err(ACC);
    }
    Ok(())
}
