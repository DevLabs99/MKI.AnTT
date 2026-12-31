-- Launch model over natural numbers. The fee is net of protocol deductions.
-- These theorems do not model the Solana runtime or prove the venue binary.
namespace MKILaunch

theorem floorShare (product creator rem : Nat)
    (split : product = creator * 100 + rem) (bounded : rem < 100) :
    creator = product / 100 := by omega

theorem splitConserves (net creator : Nat) (cap : creator ≤ net) :
    creator + (net - creator) = net := by omega

theorem exactRemainder (net creator partner : Nat) (sum : creator + partner = net) :
    partner = net - creator := by omega

theorem oneShort (expected paid partner net : Nat)
    (short : paid + 1 = expected) (total : paid + partner = net) (cap : expected ≤ net) :
    net - expected < partner := by omega

theorem noEarlyMigration (reserve required amount : Nat)
    (early : reserve + amount + 1 ≤ required) :
    reserve + amount < required := by omega

theorem lockAll (locked free total : Nat)
    (allocated : locked + free = total) (full : total ≤ locked) :
    free = 0 := by omega

theorem reserveCap (beforeIn delta threshold : Nat)
    (cap : beforeIn + delta ≤ threshold) (limit : threshold ≤ 500000000000) :
    beforeIn + delta ≤ 500000000000 := by omega

theorem wholeSolReserve (sol : Nat) (lo : 100 ≤ sol) (hi : sol ≤ 500) :
    100000000000 ≤ sol * 1000000000 ∧ sol * 1000000000 ≤ 500000000000 := by omega

theorem fixedSupply (sold left capacity : Nat)
    (sum : sold + left = capacity) (limit : capacity ≤ 1000000000000000) :
    sold ≤ 1000000000000000 := by omega

-- For a positive square-root price offset, adding reserve cannot reduce price.
theorem priceStep (sqrtStart sqrtEnd step : Nat)
    (move : sqrtStart + step = sqrtEnd) : sqrtStart ≤ sqrtEnd := by omega
-- Nominal rates, before integer rounding. The protocol keeps 20% of
-- each fee. Additional partner or LP allocation can only reduce the share.
theorem rewardRateCap (gross creator : Nat)
    (limit : gross ≤ 375) (allocation : creator ≤ gross * 80) :
    creator ≤ 300 * 100 := by omega

theorem rewardConservation (fee protocol creator other : Nat)
    (cut : protocol ≤ fee) (split : creator + other = fee - protocol) :
    protocol + creator + other = fee := by omega
theorem firstBuyDelivery (supply reserve received minimum : Nat)
    (pool : reserve + received = supply) (floor : minimum ≤ received)
    (positive : 0 < minimum) : reserve < supply ∧ minimum ≤ supply - reserve := by omega

theorem openingSpend (gross fee net limit : Nat)
    (sum : net + fee = gross) (cap : gross ≤ limit) : net ≤ limit := by omega
end MKILaunch
