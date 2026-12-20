-- If the input and output reserves both increase, so does their product.
-- This models a two-sided deposit, not a swap or actual token transfer.
theorem productBound (x y a b : Nat) : x * y ≤ (x + a) * (y + b) :=
  Nat.mul_le_mul (Nat.le_add_right x a) (Nat.le_add_right y b)
#print axioms productBound
