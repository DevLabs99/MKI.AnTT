# Attribution

Original work in this repository includes the album, project integration, models, hand-written Lean and AnTT examples, local worker, program-file reader and agent server. The compiler photo is user-supplied. Six additional desk scenes were generated for the project. No redistribution rights to the supplied artwork are implied.

## Upstream sources

Other contributors retain their rights to the following components.

| Component | Pinned source | Included work and changes |
| --- | --- | --- |
| rattlec | [109dccc](https://github.com/RattleSolana/rattlec/tree/109dccc01e11351735b1d96b33fba8f4c6960118) | Both playground compilers, JS bindings, deploy and verify routines, examples and libraries. Source paths are normalized into a browser file map. The interface module links this compiler. |
| Rattler | [398be33](https://github.com/RattleSolana/Rattler/tree/398be33953f8d4a4028fc7d12a310d4cb45351df) | Templates with program names substituted, standard libraries and TypeScript generator. The client build removes CLI and test scaffolding from the generator and adapts the import path. The five checked-in clients were generated from the bundled templates. The VM fixtures adapt the pinned TypeScript harness and program tests. |
| Lean SVM | [a35d0e9](https://github.com/aeyakovenko/lean-svm/tree/a35d0e97a56f936c8ea89a77ed597cb1fc9e4d4c) | Noop and Counter examples, used with the external compiler. |
| AnTT | [3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56) | Copyright 2026 Anthropic PBC. The bridge adapts the upstream Mathlib helper to standalone declarations. The translator and both checkers are built externally. |

## License files

The four upstream components are covered by the Apache License 2.0, with notices in [public/licenses](public/licenses). The [AnTT notice](public/licenses/AnTT-NOTICE.txt) accompanies its [license](public/licenses/AnTT.txt). External build tools and linked checkouts retain their own licenses. The Rust interface module also includes serde_json and its dependencies under the license terms in that directory. The font licenses are included alongside their third-party packages. This independent project makes no claim to upstream endorsement.

The transaction lab uses the LiteSVM 1.6.4 native package and Solana client libraries from the separate pinned lab dependency manifest. The project ZIP importer uses fflate. Their source distributions carry the applicable dependency licenses.
