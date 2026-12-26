
-- Soundness of the fixed policy's two Euclidean divisions.
theorem certificate (total c t q r w s : Nat)
    (split : q * 10000 + r = total) (_low : r < 10000)
    (prod : w * 10000 + s = r * 5000) (high : s < 10000)
    (creditEq : c = q * 5000 + w) (sum : c + t = total) :
    c = 5000 * total / 10000 := by omega

theorem limited (total c t : Nat) (sum : c + t = total) (limit : total ≤ 1000000) :
    c ≤ 1000000 := by omega
#print axioms certificate
#print axioms limited
