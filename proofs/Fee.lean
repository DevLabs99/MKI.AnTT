-- One split in natural base units. The remainder belongs to the treasury.
theorem feeConserved (total creator : Nat) (cap : creator ≤ total) :
    total - creator + creator = total :=
  Nat.sub_add_cancel cap
#print axioms feeConserved
