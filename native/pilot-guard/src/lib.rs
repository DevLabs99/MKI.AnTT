#![no_std]
// v1.5 pilot. Legacy settlement format remains in transaction-guard.
use pinocchio::{
    cpi::{invoke, set_return_data, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{
        clock::Clock,
        instructions::{Instructions, IntrospectedInstruction as Ix},
        Sysvar,
    },
    AccountView, Address, ProgramResult,
};
use pinocchio_system::instructions::{Allocate, Assign, CreateAccount, Transfer};
pinocchio::program_entrypoint!(process, 12);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

#[used]
#[no_mangle]
pub static MODELS: [u8; 32] = *include_bytes!(concat!(env!("OUT_DIR"), "/models.bin"));
const SYS: Address = Address::new_from_array([0; 32]);
const SPL: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const WSOL: Address = Address::from_str_const("So11111111111111111111111111111111111111112");
const DLMM: Address = Address::from_str_const("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
const DAMM: Address = Address::from_str_const("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
const SWAP: [u8; 8] = [65, 75, 63, 76, 235, 91, 91, 136];
const EXACT: [u8; 8] = [43, 215, 247, 132, 137, 60, 243, 81];
const BAD: ProgramError = ProgramError::Custom(7400);
const ORDER: ProgramError = ProgramError::Custom(7401);
const ACCOUNT: ProgramError = ProgramError::Custom(7402);
const CERT: ProgramError = ProgramError::Custom(7403);
const BUDGET: ProgramError = ProgramError::Custom(7404);
const STALE: ProgramError = ProgramError::Custom(7405);
const FILL: ProgramError = ProgramError::Custom(7406);
const VENUE: ProgramError = ProgramError::Custom(7407);

fn word(d: &[u8], off: usize) -> u64 {
    u64::from_le_bytes(d[off..off + 8].try_into().unwrap())
}
fn key(ix: &Ix, i: usize) -> Result<Address, ProgramError> {
    Ok(ix.get_instruction_account_at(i)?.key)
}
fn keys(ix: &Ix, expected: &[&Address]) -> ProgramResult {
    if ix.num_account_metas() != expected.len() {
        return Err(ORDER);
    }
    for (i, k) in expected.iter().enumerate() {
        if key(ix, i)? != **k {
            return Err(ACCOUNT);
        }
    }
    Ok(())
}
fn balance(t: &AccountView, mint: &AccountView, owner: &Address) -> Result<u64, ProgramError> {
    if !t.owned_by(&SPL)
        || !mint.owned_by(&SPL)
        || mint.data_len() != 82
        || t.data_len() != 165
        || !t.is_writable()
    {
        return Err(ACCOUNT);
    }
    let d = t.try_borrow()?;
    let (ata, _) = Address::find_program_address(
        &[owner.as_ref(), SPL.as_ref(), mint.address().as_ref()],
        &ATA,
    );
    if &ata != t.address()
        || d[108] != 1
        || &d[..32] != mint.address().as_ref()
        || &d[32..64] != owner.as_ref()
        || d[72..76] != [0; 4]
        || d[129..133] != [0; 4]
    {
        return Err(ACCOUNT);
    }
    Ok(word(&d, 64))
}

// Limit preparation to the user's ATAs and, for a fresh native input,
// the exact capped lamports followed immediately by SyncNative.
#[inline(never)]
fn setup(
    sys: &Instructions<pinocchio::account::Ref<'_, [u8]>>,
    n: usize,
    a: &[AccountView],
    wrap: u8,
    cap: u64,
) -> ProgramResult {
    let owner = a[0].address();
    let units = sys.load_instruction_at(0)?;
    let price = sys.load_instruction_at(1)?;
    let u = units.get_instruction_data();
    let p = price.get_instruction_data();
    if units.get_program_id() != &COMPUTE
        || price.get_program_id() != &COMPUTE
        || units.num_account_metas() != 0
        || price.num_account_metas() != 0
        || u.len() != 5
        || u[0] != 2
        || u32::from_le_bytes(u[1..].try_into().unwrap()) > 400000
        || p.len() != 9
        || p[0] != 3
        || word(p, 1) > 100000
    {
        return Err(BUDGET);
    }
    let mut pos = 2;
    let mut fresh = false;
    for i in 1..=2 {
        if pos == n {
            break;
        }
        let ix = sys.load_instruction_at(pos)?;
        if ix.get_program_id() != &ATA || key(&ix, 1)? != *a[i].address() {
            continue;
        }
        if !ix.get_instruction_data().is_empty() {
            return Err(ORDER);
        }
        keys(
            &ix,
            &[owner, a[i].address(), owner, a[i + 2].address(), &SYS, &SPL],
        )?;
        fresh |= i == wrap as usize;
        pos += 1;
    }
    if (wrap == 1 || wrap == 2) && !fresh {
        return Err(ORDER);
    }
    if wrap == 1 || wrap == 3 {
        let pay = sys.load_instruction_at(pos)?;
        let d = pay.get_instruction_data();
        if pay.get_program_id() != &SYS
            || d.len() != 12
            || d[..4] != [2, 0, 0, 0]
            || word(d, 4) == 0
            || word(d, 4) > cap
            || (wrap == 1 && word(d, 4) != cap)
        {
            return Err(ORDER);
        }
        keys(&pay, &[owner, a[1].address()])?;
        let sync = sys.load_instruction_at(pos + 1)?;
        if sync.get_program_id() != &SPL || sync.get_instruction_data() != [17] {
            return Err(ORDER);
        }
        keys(&sync, &[a[1].address()])?;
        pos += 2;
    }
    if pos != n {
        return Err(ORDER);
    }
    Ok(())
}
#[inline(never)]
fn venue(ix: &Ix, a: &[AccountView], dl: bool, exact: bool, cap: u64, floor: u64) -> ProgramResult {
    let pid = if dl { DLMM } else { DAMM };
    let pool = &a[5];
    let p = pool.try_borrow()?;
    let d = ix.get_instruction_data();
    let (off, vault, token, user, program) = if dl {
        (88, 2, 4, 10, 15)
    } else {
        (168, 4, 2, 8, 13)
    };
    if ix.get_program_id() != &pid
        || !pool.owned_by(&pid)
        || key(ix, if dl { 0 } else { 1 })? != *pool.address()
        || p.len() != if dl { 904 } else { 1112 }
        || d.len() != if dl { 32 } else { 25 }
        || key(ix, program)? != pid
        || key(ix, token)? != *a[1].address()
        || key(ix, token + 1)? != *a[2].address()
        || key(ix, user)? != *a[0].address()
        || key(ix, user + 1)? != SPL
        || key(ix, user + 2)? != SPL
    {
        return Err(VENUE);
    }
    let x = key(ix, 6)?;
    let y = key(ix, 7)?;
    if !((&x == a[3].address() && &y == a[4].address())
        || (&x == a[4].address() && &y == a[3].address()))
    {
        return Err(VENUE);
    }
    for (i, k) in [x, y, key(ix, vault)?, key(ix, vault + 1)?]
        .iter()
        .enumerate()
    {
        if &p[off + 32 * i..off + 32 * (i + 1)] != k.as_ref() {
            return Err(VENUE);
        }
    }
    let (first, second) = if !dl && exact {
        (floor, cap)
    } else {
        (cap, floor)
    };
    if d[..8] != if dl && exact { EXACT } else { SWAP }
        || word(d, 8) != first
        || word(d, 16) != second
    {
        return Err(VENUE);
    }
    if dl {
        if d[24..] != [2, 0, 0, 0, 0, 0, 1, 0] || key(ix, 9)? != pid || ix.num_account_metas() < 17
        {
            return Err(VENUE);
        }
    } else if d[24] != if exact { 2 } else { 0 }
        || key(ix, 11)? != pid
        || ix.num_account_metas() != 14
    {
        return Err(VENUE);
    }
    Ok(())
}

// Pilot state is never created from a swap instruction. Every configuration
// change is a separate wallet signature with an optimistic revision check.
const POLICY: ProgramError = ProgramError::Custom(7500);
const PAUSED: ProgramError = ProgramError::Custom(7501);
const DELAY: ProgramError = ProgramError::Custom(7502);
const QUORUM: ProgramError = ProgramError::Custom(7503);
const COMPUTE: Address = Address::from_str_const("ComputeBudget111111111111111111111111111111");
const OPS: [Address; 3] = include!(concat!(env!("OUT_DIR"), "/operators.rs"));
const DAY: u64 = 86400;
const SIZE: usize = 152;
#[cfg(not(feature = "mainnet"))]
const USDC: Address = Address::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
#[cfg(not(feature = "mainnet"))]
const POOLS: [Address; 2] = [
    Address::from_str_const("3xoczq45qQL5e2vsq1c8LeyoRqxJBggnF3tMZUvHE68Y"),
    Address::from_str_const("A7sYJqmWsqyKzkyEZg8fQrMWFKdrFpQA4E1Msa9Pnvur"),
];
#[cfg(feature = "mainnet")]
const USDC: Address = Address::from_str_const("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
#[cfg(feature = "mainnet")]
const POOLS: [Address; 1] = [Address::from_str_const(
    "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6",
)];

fn put(d: &mut [u8], i: usize, n: u64) {
    d[i..i + 8].copy_from_slice(&n.to_le_bytes())
}
fn tick(d: &mut [u8], i: usize, expected: u64) -> ProgramResult {
    if word(d, i) != expected {
        return Err(STALE);
    }
    put(d, i, expected.checked_add(1).ok_or(STALE)?);
    Ok(())
}

#[inline(never)]
fn allocate(
    id: &Address,
    w: &AccountView,
    account: &mut AccountView,
    seeds: &[Seed],
    size: usize,
) -> ProgramResult {
    if !w.is_signer() || !w.is_writable() || !w.owned_by(&SYS) || !account.is_writable() {
        return Err(ACCOUNT);
    }
    if account.owned_by(&SYS) {
        let signers = [Signer::from(seeds)];
        let create = CreateAccount::with_minimum_balance(w, account, size as u64, id, None)?;
        if account.lamports() == 0 {
            create.invoke_signed(&signers)?;
        } else {
            if !account.is_data_empty() {
                return Err(ACCOUNT);
            }
            let funding = create.lamports.saturating_sub(account.lamports());
            if funding > 0 {
                Transfer {
                    from: w,
                    to: account,
                    lamports: funding,
                }
                .invoke()?;
            }
            Allocate {
                account,
                space: size as u64,
            }
            .invoke_signed(&signers)?;
            Assign { account, owner: id }.invoke_signed(&signers)?;
        }
    }
    if !account.owned_by(id) || account.data_len() != size {
        return Err(ACCOUNT);
    }
    Ok(())
}

// No trading until two distinct operators explicitly open this deployment.
// This circuit has no withdrawal or program-upgrade privileges.
#[inline(never)]
fn circuit(id: &Address, a: &mut [AccountView], data: &[u8]) -> ProgramResult {
    if a.len() != 4
        || data.len() != 9
        || a[3].address() != &SYS
        || a[0].address() == a[1].address()
        || !a[..2]
            .iter()
            .all(|x| x.is_signer() && OPS.contains(x.address()))
    {
        return Err(QUORUM);
    }
    let (addr, b) = Address::find_program_address(&[b"circuit"], id);
    if a[2].address() != &addr {
        return Err(ACCOUNT);
    }
    let (left, right) = a.split_at_mut(2);
    let bump = [b];
    allocate(
        id,
        &left[0],
        &mut right[0],
        &[Seed::from(b"circuit"), Seed::from(&bump)],
        48,
    )?;
    let mut d = right[0].try_borrow_mut()?;
    tick(&mut d, 0, word(data, 1))?;
    put(&mut d, 8, (data[0] == 71) as u64);
    d[16..].copy_from_slice(&MODELS);
    Ok(())
}

#[inline(never)]
fn configure(id: &Address, a: &mut [AccountView], data: &[u8]) -> ProgramResult {
    if a.len() != 3 || a[2].address() != &SYS || data.len() != if data[0] == 60 { 49 } else { 9 } {
        return Err(BAD);
    }
    let (head, tail) = a.split_at_mut(1);
    let w = &head[0];
    let (addr, b) =
        Address::find_program_address(&[b"daily", w.address().as_ref(), WSOL.as_ref()], id);
    if tail[0].address() != &addr {
        return Err(ACCOUNT);
    }
    let bump = [b];
    allocate(
        id,
        w,
        &mut tail[0],
        &[
            Seed::from(b"daily"),
            w.address().as_ref().into(),
            WSOL.as_ref().into(),
            Seed::from(&bump),
        ],
        SIZE,
    )?;
    let mut d = tail[0].try_borrow_mut()?;
    let rev = word(data, 1);
    tick(&mut d, 112, rev)?;
    if rev == 0 {
        if data[0] != 60 {
            return Err(POLICY);
        }
        d[120..].copy_from_slice(&MODELS);
    }
    if d[120..] != MODELS {
        return Err(CERT);
    }
    let now = u64::try_from(Clock::get()?.unix_timestamp).map_err(|_| STALE)?;
    match data[0] {
        60 => {
            let next = &data[9..];
            let (trade, day, reserve, bps, mask) = (
                word(next, 0),
                word(next, 8),
                word(next, 16),
                word(next, 24),
                word(next, 32),
            );
            if trade == 0
                || trade > 1_000_000
                || trade > day
                || day > 4_000_000
                || reserve < 10_000_000
                || bps > 100
                || mask == 0
                || mask >= (1 << POOLS.len())
            {
                return Err(POLICY);
            }
            if rev != 0
                && (trade > word(&d, 16)
                    || day > word(&d, 24)
                    || reserve < word(&d, 32)
                    || bps > word(&d, 40)
                    || mask & !word(&d, 48) != 0
                    || word(&d, 104) != 0)
            {
                put(&mut d, 56, now.checked_add(DAY).ok_or(DELAY)?);
                d[64..104].copy_from_slice(next);
                return Ok(());
            }
            d[16..56].copy_from_slice(next);
        }
        61 => put(&mut d, 104, 1),
        62 => {
            if word(&d, 56) == 0 || now < word(&d, 56) {
                return Err(DELAY);
            }
            d.copy_within(64..104, 16);
            put(&mut d, 104, 0);
        }
        63 => {
            if word(&d, 56) == 0 {
                return Err(DELAY);
            }
        }
        _ => return Err(BAD),
    }
    d[56..104].fill(0);
    Ok(())
}
#[inline(never)]
fn enforce(id: &Address, a: &[AccountView], t: &[u8]) -> Result<u64, ProgramError> {
    let switch = &a[10];
    if !switch.owned_by(id)
        || switch.data_len() != 48
        || switch.address() != &Address::find_program_address(&[b"circuit"], id).0
    {
        return Err(PAUSED);
    }
    let c = switch.try_borrow()?;
    if word(&c, 8) != 1 || c[16..] != MODELS || word(&c, 0) != word(t, 176) {
        return Err(PAUSED);
    }
    if a[3].address() != &WSOL
        || a[4].address() != &USDC
        || POOLS.get(t[1] as usize) != Some(a[5].address())
    {
        return Err(POLICY);
    }
    let account = &a[6];
    if !account.owned_by(id)
        || !account.is_writable()
        || account.data_len() != SIZE
        || *account.address()
            != Address::find_program_address(
                &[b"daily", a[0].address().as_ref(), WSOL.as_ref()],
                id,
            )
            .0
    {
        return Err(POLICY);
    }
    let d = account.try_borrow()?;
    if word(&d, 104) != 0 {
        return Err(PAUSED);
    }
    if word(&d, 112) != word(t, 168)
        || d[120..] != MODELS
        || word(&d, 48) & (1 << t[1]) == 0
        || word(t, 56) != word(&d, 16)
        || word(t, 64) != word(&d, 24)
        || word(t, 72) != word(&d, 32)
        || u16::from_le_bytes([t[6], t[7]]) as u64 != word(&d, 40)
    {
        return Err(POLICY);
    }
    Ok(word(&d, 24))
}
fn ledger(
    a: &mut [AccountView],
    day: u64,
    cap: u64,
    paid: Option<u64>,
    limit: u64,
) -> Result<u64, ProgramError> {
    let mut d = a[6].try_borrow_mut()?;
    let prev = word(&d, 0);
    let spent = if prev == day { word(&d, 8) } else { 0 };
    if prev > day || spent > limit || cap > limit - spent {
        return Err(BUDGET);
    }
    let next = spent + paid.unwrap_or(0);
    if paid.is_some() {
        put(&mut d, 0, day);
        put(&mut d, 8, next);
    }
    Ok(next)
}
fn process(id: &Address, a: &mut [AccountView], data: &[u8]) -> ProgramResult {
    // SAFETY: zero-argument runtime syscall, no pointers or memory writes.
    if unsafe { pinocchio::syscalls::sol_get_stack_height() } != 1 || data.is_empty() {
        return Err(BAD);
    }
    match data[0] {
        60..=63 => return configure(id, a, data),
        70 | 71 => return circuit(id, a, data),
        _ => {}
    }
    if a.len() != 11
        || !a[0].is_signer()
        || !a[0].is_writable()
        || !a[0].owned_by(&SYS)
        || a[3].address() == a[4].address()
        || a[8].address() != &SYS
        || a[9].address() != &SPL
    {
        return Err(ACCOUNT);
    }
    // All transaction terms live in the signed precheck. The only valid
    // continuation is that pool's swap and a terminal one-byte settlement.
    let sys_account = a[7];
    let sys = Instructions::try_from(&sys_account)?;
    let n = sys.num_instructions();
    let cur = sys.load_current_index() as usize;
    let finish = data == [17];
    if !(5..=9).contains(&n) || cur != if finish { n - 1 } else { n - 3 } {
        return Err(ORDER);
    }
    let pre = sys.load_instruction_at(n - 3)?;
    let post = sys.load_instruction_at(n - 1)?;
    if pre.get_program_id() != id
        || post.get_program_id() != id
        || post.get_instruction_data() != [17]
        || pre.num_account_metas() != 11
        || post.num_account_metas() != 11
    {
        return Err(ORDER);
    }
    for (i, acc) in a.iter().enumerate() {
        if key(&pre, i)? != *acc.address() || key(&post, i)? != *acc.address() {
            return Err(ACCOUNT);
        }
    }
    let t = pre.get_instruction_data();
    if t.len() != 184
        || t[0] != 16
        || t[1] > 1
        || t[2] > 1
        || t[3] > 3
        || t[104..136] != MODELS
        || t[136..168] == [0; 32]
    {
        return Err(CERT);
    }
    let exact = t[2] == 1;
    let wrap = t[3] as usize;
    let bps = u16::from_le_bytes([t[4], t[5]]) as u64;
    let allowed = u16::from_le_bytes([t[6], t[7]]) as u64;
    let (input, output, slack, rem) = (word(t, 8), word(t, 16), word(t, 24), word(t, 32));
    let (start, end, per, _daily, reserve, slot) = (
        word(t, 40),
        word(t, 48),
        word(t, 56),
        word(t, 64),
        word(t, 72),
        word(t, 80),
    );
    let base = if exact { input } else { output };
    if bps > allowed
        || allowed >= 10000
        || input == 0
        || output == 0
        || word(t, 96) > 1
        || rem >= 10000
        || slack != base / 10000 * bps + (base % 10000 * bps) / 10000
        || rem != base % 10000 * bps % 10000
    {
        return Err(CERT);
    }
    let cap = if exact {
        input.checked_add(slack).ok_or(CERT)?
    } else {
        input
    };
    let floor = if exact { output } else { output - slack };
    if cap > per || start < cap || end.checked_add(output).is_none() {
        return Err(BUDGET);
    }
    let now = Clock::get()?;
    if now.slot < slot || now.slot - slot > 150 || now.unix_timestamp < 0 {
        return Err(STALE);
    }
    if wrap > 0
        && (a[if wrap == 2 { 4 } else { 3 }].address() != &WSOL
            || if wrap == 2 { end != 0 } else { start != cap })
    {
        return Err(ACCOUNT);
    }
    let daily = enforce(id, a, t)?;
    setup(&sys, n - 3, a, t[3], cap)?;
    venue(
        &sys.load_instruction_at(n - 2)?,
        a,
        t[1] == 0,
        exact,
        cap,
        floor,
    )?;
    let x = balance(&a[1], &a[3], a[0].address())?;
    let y = balance(&a[2], &a[4], a[0].address())?;
    let day = (now.unix_timestamp as u64) / 86400;
    if !finish {
        if x != start || y != end {
            return Err(STALE);
        }
        ledger(a, day, cap, None, daily)?;
        if a[0].lamports() < reserve {
            return Err(BUDGET);
        }
        return Ok(());
    }
    let paid = start.checked_sub(x).ok_or(FILL)?;
    let got = y.checked_sub(end).ok_or(FILL)?;
    if paid == 0
        || paid > cap
        || got < floor
        || (!exact && paid != input)
        || (exact && got != output)
    {
        return Err(FILL);
    }
    let used = ledger(a, day, cap, Some(paid), daily)?;
    if wrap == 1 || wrap == 2 {
        let (token, user) = (&a[wrap], &a[0]);
        let keys = [
            InstructionAccount::writable(token.address()),
            InstructionAccount::writable(user.address()),
            InstructionAccount::readonly_signer(user.address()),
        ];
        invoke(
            &InstructionView {
                program_id: &SPL,
                accounts: &keys,
                data: &[9],
            },
            &[token, user, user],
        )?;
    }
    if a[0].lamports() < reserve {
        return Err(BUDGET);
    }
    let mut result = [0u8; 32];
    for (i, v) in [paid, got, day, used].iter().enumerate() {
        result[8 * i..8 * i + 8].copy_from_slice(&v.to_le_bytes())
    }
    set_return_data(&result);
    Ok(())
}
