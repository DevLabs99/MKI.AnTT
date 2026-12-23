# Try a local MCP build

Connect a client to [mki.mts](mki.mts) over stdio using the [setup guide](../docs/agents.md). Then try these two tool calls.

| Tool | Arguments | Result |
| --- | --- | --- |
| `get_example` | `{"name":"hello.rt"}` | The bundled source |
| `compile_rattle` | `{"name":"hello.rt","assembly":true}` | Assembly, instruction count and digests |

Compare `sha256` with the executable digest in Compiler. The separate `sourceHash` covers the source text. Neither call needs a wallet.
