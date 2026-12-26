-- Two configured recipients. Keys are natural numbers, amounts are base units.
theorem floorUnique (amount q : Nat) (lo : q * 10000 ≤ amount)
    (hi : amount < (q + 1) * 10000) : q = amount / 10000 := by omega

theorem creatorCap (total bps : Nat) (cap : bps ≤ 10000) : bps * total / 10000 ≤ total := by
  have := Nat.mul_le_mul_right total cap
  omega

theorem conserve (total bps : Nat) (cap : bps ≤ 10000) :
    total - (bps * total / 10000) + (bps * total / 10000) = total :=
  Nat.sub_add_cancel (creatorCap total bps cap)

theorem remainderUnique (total bps c t : Nat) (sum : c + t = total)
    (floor : c = bps * total / 10000) : t = total - (bps * total / 10000) := by omega

def credit (key creator treasury c t : Nat) : Nat :=
  if key = creator then c else if key = treasury then t else 0

theorem creatorCredit (a b c t : Nat) : credit a a b c t = c := by simp [credit]

theorem treasuryCredit (a b c t : Nat) (distinct : b ≠ a) : credit b a b c t = t := by
  simp [credit, distinct]

theorem otherCredit (k a b c t : Nat) (x : k ≠ a) (y : k ≠ b) : credit k a b c t = 0 := by
  simp [credit, x, y]

#print axioms floorUnique
#print axioms creatorCap
#print axioms conserve
#print axioms remainderUnique
#print axioms creatorCredit
#print axioms treasuryCredit
#print axioms otherCredit

-- The fixture divides before multiplying to keep the intermediates small.
theorem splitProduct (total bps : Nat) :
    bps * total / 10000 = total / 10000 * bps + (total % 10000 * bps) / 10000 := by
  have expand : bps * total = 10000 * (total / 10000 * bps) + total % 10000 * bps := by
    rw [← Nat.mul_assoc, ← Nat.add_mul, Nat.div_add_mod, Nat.mul_comm]
  rw [expand]
  omega
#print axioms splitProduct
