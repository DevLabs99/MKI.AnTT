#![allow(unexpected_cfgs)]
use anchor_lang::prelude::*;
declare_id!("Fg6PaFpoGXkYsidMpWxTWqkZ7FEfcYkgMQHGXSyq8dpe");

#[program]
pub mod genesis_anchor {
    use super::*;
    pub fn settle(_ctx: Context<Settle>, minimum: u64, received: u64) -> Result<()> {
        require!(received >= minimum, OrderError::Minimum);
        msg!("Minimum output met");
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Settle<'info> {
    pub authority: Signer<'info>,
}

#[error_code]
pub enum OrderError {
    #[msg("Settlement fell below the signed minimum")]
    Minimum,
}
