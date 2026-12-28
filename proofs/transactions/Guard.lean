-- Natural-number model of the v1.4 transaction checks. Amounts are raw units.
-- An accepted witness specifies the quotient and remainder without u64 multiplication.
theorem slackFloor (product slack remainder : Nat)
    (split : product = slack * 10000 + remainder) (bounded : remainder < 10000) :
    slack = product / 10000 := by omega

theorem exactInput (quoted slack minimum received : Nat)
    (split : minimum + slack = quoted) (settled : minimum ≤ received) :
    quoted ≤ received + slack := by omega

theorem exactOutput (quoted slack maximum paid start finish : Nat)
    (split : quoted + slack = maximum) (cap : paid ≤ maximum)
    (balance : paid + finish = start) : start ≤ finish + quoted + slack := by omega

theorem spendCap (used maxDebit actual daily : Nat)
    (limit : used + maxDebit ≤ daily) (paid : actual ≤ maxDebit)
    (word : daily ≤ 18446744073709551615) :
    used + actual ≤ daily ∧ used + actual ≤ 18446744073709551615 := by omega

theorem conservation (before after paid fee net : Nat)
    (debit : after + paid = before) (fees : net + fee = paid) :
    before = after + net + fee := by omega

theorem liquidity (vault remaining paid minimum : Nat)
    (outflow : remaining + paid = vault) (floor : minimum ≤ paid) :
    minimum ≤ vault := by omega

theorem ownerBound (signed inputOwner outputOwner : Nat)
    (debit : signed = inputOwner) (credit : signed = outputOwner) :
    inputOwner = outputOwner := by omega

theorem order (pre venue post count : Nat) (first : pre + 1 = venue)
    (next : venue + 1 = post) (last : post + 1 = count) : count = pre + 3 := by omega

#print axioms slackFloor
#print axioms exactInput
#print axioms exactOutput
#print axioms spendCap
#print axioms conservation
#print axioms liquidity
#print axioms ownerBound
#print axioms order

theorem splitProduct (total bps : Nat) :
    bps * total / 10000 = total / 10000 * bps + (total % 10000 * bps) / 10000 := by
  have expand : bps * total = 10000 * (total / 10000 * bps) + total % 10000 * bps := by
    rw [← Nat.mul_assoc, ← Nat.add_mul, Nat.div_add_mod, Nat.mul_comm]
  rw [expand]
  omega
#print axioms splitProduct


theorem belowFloor (quote discount minimum received : Nat)
    (sum : minimum + discount = quote) (oneShort : received + 1 = minimum) :
    received + discount < quote := by omega

theorem reserveAfter (start fee rent wrapped reserve : Nat)
    (funded : fee + rent + wrapped + reserve ≤ start) :
    reserve ≤ start - fee - rent - wrapped := by omega

#print axioms belowFloor
#print axioms reserveAfter
