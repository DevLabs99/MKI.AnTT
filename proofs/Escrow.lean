-- A claim can only be approved once both release slots have passed.
theorem lockBound (start delay now : Nat) (ready : start + delay ≤ now) :
    start ≤ now :=
  Nat.le_trans (Nat.le_add_right start delay) ready
#print axioms lockBound
