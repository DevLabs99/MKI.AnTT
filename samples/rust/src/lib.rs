#![allow(unexpected_cfgs)]
use solana_program::{account_info::AccountInfo, entrypoint, entrypoint::ProgramResult, program_error::ProgramError, pubkey::Pubkey};
entrypoint!(process);
pub fn process(_: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if !accounts.first().is_some_and(|a| a.is_signer) {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if data.len() != 16 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let minimum = u64::from_le_bytes(data[..8].try_into().unwrap());
    let received = u64::from_le_bytes(data[8..].try_into().unwrap());
    if received < minimum {
        return Err(ProgramError::Custom(6000));
    }
    Ok(())
}
