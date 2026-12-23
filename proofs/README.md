# One fee split, two proofs

[Fee.lean](Fee.lean) and [Fee.antt](Fee.antt) check the same rule. If the creator receives at most the total fee, the creator’s share plus the remainder equals the total.

Try splitting 101 units in half. Rounding down gives the creator 50 and the treasury 51. Rounding up reverses those amounts. Both satisfy the theorem, so the program still needs a rounding rule.

The other pairs cover [budget limits](Budget.lean), [release timing](Escrow.lean) and [reserve products](Liquidity.lean). The [Lean programs](programs/) are separate compilation examples.
