import Rehearsal, { OpenRehearsal, type Snapshot } from './UpgradeRoom'
import ReleaseRoom from './Release'
import { asset } from './asset'
import { lazy, Suspense, useState, useEffect } from 'react'
import ProofStudio from './ProofStudio'
import ProgramShelf from './ProgramShelf'
import Network from './Network'
import Lab from './Lab'
import Workspace from './Workspace'
import Editor from './Editor'
import Compare from './Compare'
import { read, write, stash, save, type Files } from './program'
import './desk.css'
import Community, { ServiceState, serviceBase } from './Community'

const Guards = lazy(() => import('./GuardRoom'))
const Verified = lazy(() => import('./VerifiedRoom'))
const FeeRoom = lazy(() => import('./FeeRoom'))

const tools = [
  'search_docs',
  'read_doc',
  'search_explore',
  'get_example',
  'compile_rattle',
  'generate_client',
  'compare_programs',
  'inspect_proofs',
  'prove_lean',
  'check_antt',
  'translate_proof',
  'compile_lean',
  'get_cluster_status',
  'get_validator',
  'get_client_mix',
  'get_recent_blocks',
  'get_program_activity',
  'inspect_program',
  'verify_program',
  'about',
  'read_explore_entry',
  'explain_failure',
  'get_rattle_node_report',
  'genesis_policy',
  'genesis_verify',
  'genesis_inspect',
  'execution_quote',
  'execution_rehearse',
  'transaction_discover',
  'transaction_quote',
  'transaction_simulate',
  'transaction_inspect',
]
function Snippet({ code }: { code: string }) {
  const [state, set] = useState('Copy')
  return (
    <div className="snippet">
      <pre>{code}</pre>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code)
            set('Copied')
          } catch {
            set('Select the text to copy')
          }
          setTimeout(() => set('Copy'), 2500)
        }}
      >
        {state}
      </button>
    </div>
  )
}
function Agents() {
  const [term, find] = useState('')
  return (
    <>
      <section className="panel">
        <div className="row bar">
          <h2>Hosted MCP</h2>
          <span className="signal">9 READ-ONLY TOOLS</span>
        </div>
        <ServiceState />
        <p>
          Explore approved projects, inspect deployed programs or check voting and network data. No wallet
          access. Directory descriptions come from contributors. Treat them as data.
        </p>
        <h3>Claude Code</h3>
        <Snippet code={'claude mcp add --transport http mki ' + serviceBase + '/mcp'} />
        <h3>Codex</h3>
        <Snippet code={'codex mcp add mki --url ' + serviceBase + '/mcp'} />
        <p>Try “Find counter.rt, inspect its devnet address and report its upgrade authority.”</p>
        <h3>Developer API</h3>
        <div className="row">
          <a href={asset('/mki-sdk.ts')} download="mki-sdk.ts">
            TypeScript SDK ↓
          </a>
          <a href={serviceBase + '/v1/openapi.json'} rel="noreferrer" target="_blank">
            OpenAPI ↗
          </a>
          <a href={serviceBase + '/v1/about'} rel="noreferrer" target="_blank">
            Endpoints ↗
          </a>
        </div>
        <Snippet
          code={
            "import { createMki } from './mki-sdk.ts'\nconst mki = createMki({ base: '" +
            serviceBase +
            "' })\nconst projects = await mki.projects({ q: 'counter' })\nconsole.log(projects.items, await mki.network('devnet'))"
          }
        />
        <p>
          Switch to the local server below for compilation and proof tools. The hosted API limits read
          requests to 100 per minute per client.
        </p>
      </section>
      <section className="panel">
        <h2>Connect your agent</h2>
        <p>
          Run the local MCP server with Node 22.18 or newer. Install the dependencies with npm ci in the
          extracted project directory. Pick one client below. No private key or wallet connection is
          required.
        </p>
        <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
          Download native tools and agent server ↓
        </a>
        <h3>Claude Code</h3>
        <Snippet code={'claude mcp add --transport stdio mki-antt -- node "$PWD/agents/mki.mts"'} />
        <h3>Codex</h3>
        <Snippet code={'codex mcp add mki-antt -- node "$PWD/agents/mki.mts"'} />
        <details>
          <summary>Desktop client JSON</summary>
          <Snippet
            code={JSON.stringify(
              { mcpServers: { 'mki-antt': { command: 'node', args: ['/absolute/path/agents/mki.mts'] } } },
              null,
              2,
            )}
          />
        </details>
        <details>
          <summary>Upstream Rattle MCP</summary>
          <p>
            The hosted upstream server is independent. The local get_rattle_node_report tool queries it
            without forwarding local data. Requests to it leave your machine. Keep private code on the local
            server.
          </p>
          <Snippet code="claude mcp add --transport http rattle https://www.rattlesolana.xyz/mcp" />
          <Snippet code="codex mcp add rattle --url https://www.rattlesolana.xyz/mcp" />
        </details>
      </section>
      <section className="panel">
        <h2>{tools.length} local tools</h2>
        <p>
          Try “Compile rattler_escrow.rt, then check the Escrow proof and explain exactly what it covers.”
        </p>
        <input
          aria-label="Filter MCP tools"
          placeholder="Search tools"
          value={term}
          onChange={(e) => find(e.target.value)}
        />
        {tools.map(
          (t, i) =>
            t.includes(term.toLowerCase()) && (
              <div className="entry" key={t}>
                <b>{t}</b>
                <span>
                  {t === 'get_rattle_node_report'
                    ? 'Upstream report'
                    : t.startsWith('transaction_')
                      ? 'Devnet · read only'
                      : i >= 19
                        ? 'Local utility'
                        : i < 4
                          ? 'Local index'
                          : i < 7
                            ? 'Local WebAssembly'
                            : i < 12
                              ? 'Recorded or native'
                              : 'Read-only RPC'}
                </span>
              </div>
            ),
        )}
        <p>
          Proof requests return stored results by default. With the native tools installed, use rerun to
          recheck a bundled proof. No signing or arbitrary native source execution is exposed through MCP.
        </p>
      </section>
    </>
  )
}
function Archive({ data }: { data: Files }) {
  const [term, find] = useState('')
  const list = Object.entries(data.examples).filter(([name, text]) =>
    (name + ' ' + text).toLowerCase().includes(term.toLowerCase()),
  )
  return (
    <>
      <section className="panel">
        <div className="row bar">
          <h2>Source collection</h2>
          <input
            value={term}
            aria-label="Search files"
            placeholder="Name or source text"
            onChange={(e) => find(e.target.value)}
          />
          <span>{list.length} programs</span>
        </div>
        {list.map(([file, text]) => (
          <div className="entry" key={file}>
            <div>
              <b>{file}</b> {read(stash(file), text) !== text ? ' · edited' : ''}
              <p>
                {text
                  .split('\n')
                  .find((line) => line.startsWith('//! '))
                  ?.slice(4) || 'Rattle program'}
              </p>
            </div>
            <div className="row">
              <button onClick={() => save(file, read(stash(file), text))}>.rt ↓</button>
              <button
                onClick={() => {
                  write('mki.active', file)
                  location.hash = 'compiler'
                }}
              >
                Open
              </button>
            </div>
          </div>
        ))}
        {!list.length && <p>No programs contain that text.</p>}
      </section>
      <Community />
      <section className="panel">
        <ProgramShelf />
      </section>
    </>
  )
}
function Docs() {
  return (
    <section className="panel manual">
      <h2>First run</h2>
      <p>
        Pick a photo with the arrow keys or swipe. Press Enter to open the selected tool. Escape returns to
        the album. Use Ctrl or ⌘ K to switch desks. The sound button enables a shutter effect.
      </p>
      <h3>01 · Compile and inspect</h3>
      <p>
        Open <a href="#compiler">Compiler</a>, select rattler_counter.rt and press Ctrl or ⌘ Enter. Inspect
        the assembly, hex dump and digest. The IDL & client tab generates both interface formats and a
        TypeScript client from the active source and bundled modules. Import a single .rt file from disk or
        a public GitHub file URL. Private drafts stay in this browser unless exported.
      </p>
      <p>
        On Deploy, connect Phantom or Solflare on devnet. Compile hello.rt, review the program address, rent
        and fees, then sign. Invoke it with empty data and no accounts. Export the verified receipt. For
        upgrades, compile the replacement and use the original program ID. A transfer hands control to a
        different wallet. Reopen the same build with the same payer to resume a partial upload or recover
        its buffer rent. Check pending signatures first.
      </p>
      <h3>Project files &amp; transaction tests</h3>
      <p>
        Switch Compiler to Project files to open a repository or ZIP. Keep a copy with Export ZIP. Select
        your entry point, then Build project. The active draft stays in this browser.
      </p>
      <p>
        In Examples, compile rattler_counter.rt, rattler_vault.rt, rattler_escrow.rt, rattler_amm.rt or
        rattler_multisig.rt. Open Test &amp; prove to see the matching suite. A failed transaction passes a
        negative test only when the expected outcome occurs. Export Report JSON to keep the build manifest
        and logs.
      </p>
      <p>
        In Prover, select Custom proof for paired arithmetic statements. Railway requires the private
        staging code. For local mode run npm run lab:prepare, load the native environment, then npm run lab.
        No wallet is involved in VM tests.
      </p>
      <h3>02 · Check a claim</h3>
      <p>
        In <a href="#prover">Prover</a>, compare the source for Fee conservation in Lean 4 and AnTT. Change
        a character and watch the recorded result disappear. Reset to restore the original. Each run log
        lists the assumptions reported by that tool. The bridge checks translated Lean terms using both AnTT
        kernels. A matching recorded source is distinct from running a new proof.
      </p>
      <p>
        For a fresh run,{' '}
        <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
          download the tools kit
        </a>
        , read docs/native.md, then pair the Java worker. Treat custom Lean code as executable code. Keep
        the local worker off the public internet. Use a clean environment without credentials.
      </p>
      <h3>On-chain guards · 1.1.0</h3>
      <p>
        Open <a href="#compiler?view=guards">On-chain guards</a> to compile a payout policy, inspect the
        arithmetic certificate or try a changed remainder. Run fresh Lean, AnTT and LiteSVM checks with a
        local pairing code. Use a program address for a read-only devnet registry comparison.
      </p>
      <h3>Verified Release · 1.0.0</h3>
      <p>
        Open <a href="#compiler?view=verified">Verified Release</a> and run the faulty counter. Inspect the
        difference between a clean start and an upgrade after the first increment. Export the plan for a
        fresh local check or CI. Each report contains both sources and executables.
      </p>
      <h3>Fee rehearsal · 0.9.0</h3>
      <p>
        Open <a href="#compiler?view=fees">Fee rehearsal</a> and try Round up. Both payouts still add up to
        101, but the creator now gets the extra lamport. Try Swap recipients to see why checking amounts
        alone can miss an error. Compare the recorded vault balances below the calculator and inspect the
        Lean and AnTT models.
      </p>
      <h3>Upgrade rehearsal · 0.8.0</h3>
      <p>
        Open <a href="#compiler?view=rehearsal">Upgrade rehearsal</a> and compare a baseline with a
        candidate. Load each program with its build lock or choose Use as candidate after a release check.
        Set optional limits for executable growth and extra compute units per transaction. Only a live run
        sends programs to a lab.
      </p>
      <h3>Release checks · 0.7.0</h3>
      <p>
        Open <a href="#compiler?view=release">Release checks</a> and switch the counter to Always add 1.
        Compare the program state with each premise and the conclusion. Recorded samples use the exact
        bundled inputs. Run live suite sends the compiled program and claim to your chosen lab.
      </p>
      <p>
        Use Check release after compiling your own example or project. Export a lock, then load it beside a
        later build to find changed files. Compare a .so locally to locate the first differing byte. The
        tools download includes the same checks for CI under scripts/release.mjs.
      </p>
      <h3>Verification lab · 0.6.0</h3>
      <p>
        Open <a href="#prover?view=lab">Custom proof</a> or a named Compiler suite under Test &amp; prove.
        Save a version to use as your baseline. Invariant Generator suggests goals from the premises. Proof
        Diff compares the goal, assumptions, methods and build hashes. Dual Checker shows the generated code
        and separate results from Lean 4 and AnTT.
      </p>
      <p>
        Try changing the counter goal to current &lt;= prior. Search for a counterexample in Regression Lab,
        then restore the original goal in Proof Diff. Replay checks the five built-in models or up to twelve
        saved versions using the selected worker. Sampling runs locally and is not a proof.
      </p>
      <p>
        Proof Monitor tracks drift and can watch a devnet program while open. Verification Passport exports
        a portable, unsigned snapshot. Imported outcomes are historical. Recheck the claim and verify
        program bytes separately. Saved versions stay in this browser until removed.
      </p>
      <h3>03 · Compare policies</h3>
      <p>
        Open <a href="#compare">Compare</a> to see how two valid fee distributions can disagree by a single
        unit. The Rust calculator uses bounded integer arithmetic. Each example represents one test case. A
        theorem ranges over all inputs satisfying its hypotheses.
      </p>
      <h3>04 · Verify bytes</h3>
      <p>
        In <a href="#verify">Verify</a>, recompile an example and load a local .so. Local comparison is
        exact. The devnet shelf also allows trailing zero padding in loader accounts and tries the
        historical compiler. The result applies only to the displayed slot. Check the upgrade authority and
        repeat after every upgrade.
      </p>
      <h3>05 · Network</h3>
      <p>
        Read confirmed cluster data on <a href="#network">Network</a>. Public RPCs can throttle requests.
        Refresh on demand or poll every 30 seconds. Validator pulse shows sample throughput, vote lag and
        stake concentration. A reported client version is supplied by a peer. The experimental discovery
        client is separate from these RPC reads.
      </p>
      <h3>06 · Archive and Rattler</h3>
      <p>
        The <a href="#archive">Archive</a> contains ten compiler examples and eight framework templates.
        Save your own devnet byte matches locally and share exported receipts. Recheck every imported
        record. For a full native project, extract the tools kit and run the following in an isolated
        checkout.
      </p>
      <Snippet
        code={
          'scripts/rattler.sh\nexport PATH="$PWD/.tools/bin:$PATH"\nrattle new my-vault --template vault\ncd my-vault\nrattle test\nrattle client'
        }
      />
      <p>Rattler can generate program keypairs on build. Keep those out of version control.</p>
      <h3>07 · Agent access</h3>
      <p>
        Set up the <a href="#agents">local MCP server</a> for examples, compilation, proof requests and
        cluster reads. Network lookups send public addresses to Solana RPC. The local server has no wallet
        methods.
      </p>
      <h3>Research & licenses</h3>
      <p>
        These examples are for research and devnet use. There is no independent audit of the combined
        system. A checked model does not certify a different program or a deployed binary.
      </p>
      {Object.entries({
        rattlec: 'RattleSolana/rattlec',
        Rattler: 'RattleSolana/Rattler',
        AnTT: 'anthropics/rattle',
        'lean-svm': 'aeyakovenko/lean-svm',
      }).map(([k, r]) => (
        <div className="entry" key={k}>
          <a href={'https://github.com/' + r} rel="noreferrer" target="_blank">
            {k} source ↗
          </a>
          <a href={asset('/licenses/' + k + '.txt')} target="_blank" rel="noreferrer">
            License
          </a>
        </div>
      ))}
    </section>
  )
}
function Switchboard({ data }: { data?: Files }) {
  const current = () =>
    data
      ? location.hash.endsWith('?view=guards')
        ? 6
        : location.hash.endsWith('?view=verified')
          ? 5
          : new URLSearchParams(location.hash.split('?')[1]).get('view') === 'fees'
            ? 4
            : location.hash.endsWith('?view=rehearsal')
              ? 3
              : location.hash.endsWith('?view=release')
                ? 2
                : location.hash.endsWith('?view=project')
                  ? 1
                  : 0
      : location.hash.endsWith('?view=lab')
        ? 1
        : 0
  const [selected, pick] = useState(current)
  const [snapshot, keep] = useState<Snapshot>()
  useEffect(() => {
    const update = () => pick(current())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [data])
  const options = data
    ? [
        'Examples',
        'Project files',
        'Release checks',
        'Upgrade rehearsal',
        'Fee rehearsal',
        'Verified Release',
        'On-chain guards',
      ]
    : ['Proof library', 'Custom proof']
  const hashes = data
    ? [
        '#compiler',
        '#compiler?view=project',
        '#compiler?view=release',
        '#compiler?view=rehearsal',
        '#compiler?view=fees',
        '#compiler?view=verified',
        '#compiler?view=guards',
      ]
    : ['#prover', '#prover?view=lab']
  return (
    <>
      <div className="labNav">
        {options.map((name, i) => (
          <button
            key={name}
            aria-pressed={selected === i}
            onClick={() => {
              pick(i)
              history.replaceState(history.state, '', hashes[i])
            }}
          >
            {name}
          </button>
        ))}
        <small>{data ? 'Rattle 0.4.0 / LiteSVM' : 'Verification lab · 0.6.0'}</small>
      </div>
      {data ? (
        <OpenRehearsal.Provider
          value={(candidate) => {
            keep(candidate)
            pick(3)
            history.replaceState(history.state, '', hashes[3])
            window.scrollTo(0, 0)
          }}
        >
          {selected === 6 ? (
            <Suspense fallback={<p>Opening guard workbench…</p>}>
              <Guards data={data} />
            </Suspense>
          ) : selected === 5 ? (
            <Suspense fallback={<p>Opening Verified Release…</p>}>
              <Verified data={data} />
            </Suspense>
          ) : selected === 4 ? (
            <Suspense fallback={<p>Opening fee rehearsal…</p>}>
              <FeeRoom />
            </Suspense>
          ) : selected === 3 ? (
            <Rehearsal data={data} snapshot={snapshot} />
          ) : selected === 2 ? (
            <ReleaseRoom data={data} />
          ) : selected === 1 ? (
            <Workspace data={data} />
          ) : (
            <Editor data={data} />
          )}
        </OpenRehearsal.Provider>
      ) : selected === 1 ? (
        <section className="panel">
          <Lab />
        </section>
      ) : (
        <>
          <div className="intLaunch">
            <b>Verification lab</b>
            <span>Generate invariants, compare proof versions and replay saved checks.</span>
            <a href="#prover?view=lab">Open lab ↗</a>
          </div>
          <ProofStudio />
        </>
      )}
    </>
  )
}
export default function Desk({ id }: { id: string }) {
  const [files, set] = useState<Files>(),
    [error, fail] = useState(false)
  useEffect(() => {
    if (!['compiler', 'archive', 'verify', 'compare'].includes(id)) return
    fetch(asset('/engine/examples.json'))
      .then((r) => r.json())
      .then(set)
      .catch(() => fail(true))
  }, [id])
  return (
    <div className="desk">
      {id === 'prover' ? (
        <Switchboard key={id} />
      ) : id === 'docs' ? (
        <Docs />
      ) : id === 'agents' ? (
        <Agents />
      ) : id === 'network' ? (
        <Network />
      ) : error ? (
        <p>
          Could not read examples. <button onClick={() => location.reload()}>Retry</button>
        </p>
      ) : !files ? (
        <p>Reading examples…</p>
      ) : id === 'archive' ? (
        <Archive data={files} />
      ) : id === 'compare' ? (
        <Compare data={files} />
      ) : id === 'verify' ? (
        <>
          <section className="panel">
            <ProgramShelf />
          </section>
          <h2>Compare a file</h2>
          <Editor verify data={files} />
        </>
      ) : (
        <Switchboard key={id} data={files} />
      )}
    </div>
  )
}
