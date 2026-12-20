-- Fill sizes and budget are all denominated in one token.
theorem budgetBound (spent fill cap : Nat) (ok : fill ≤ cap - spent)
    (old : spent ≤ cap) : spent + fill ≤ cap := by
  omega
#print axioms budgetBound
