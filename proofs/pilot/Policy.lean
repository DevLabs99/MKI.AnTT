-- Deployment-independent policy predicates over raw, non-negative units.
theorem twoFills (spent first second cap₁ cap₂ dayLimit : Nat)
    (a : first ≤ cap₁) (b : second ≤ cap₂) (budget : spent + first + cap₂ ≤ dayLimit) :
    spent + first + second ≤ dayLimit := by omega

theorem delayBound (requested effective now : Nat)
    (waiting : requested + 86400 = effective) (ready : effective ≤ now) :
    requested + 86400 ≤ now := by omega

theorem reducedTrade (paid cap reduced original : Nat)
    (fill : paid ≤ cap) (policy : cap ≤ reduced) (tight : reduced ≤ original) :
    paid ≤ original := by omega

theorem feeCeiling (microLamports : Nat) (budget : microLamports ≤ 40000000000) :
    (microLamports + 999999) / 1000000 ≤ 40000 := by omega

#print axioms twoFills
#print axioms delayBound
#print axioms reducedTrade
#print axioms feeCeiling
