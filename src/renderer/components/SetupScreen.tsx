import type { BinaryView } from '../../shared/ipc.ts';

export const REQUIRED_BINARIES = ['claude'] as const;

export function missingRequiredBinaries(binaries: readonly BinaryView[]): BinaryView[] {
  return binaries.filter((binary) => (REQUIRED_BINARIES as readonly string[]).includes(binary.name) && binary.path === null);
}

export const SETUP_NEXT_STEP = 'Install it in one of these paths, then quit and open binnacle again. binnacle looks for it only when it starts, so this screen does not change while it is open.';

export function SetupScreen({ missing, onQuit }: { missing: BinaryView[]; onQuit: () => void }) {
  return (
    <main className="setup-screen" aria-labelledby="setup-title">
      <h1 id="setup-title">Setup needed</h1>
      {missing.map((binary) => (
        <section className="setup-item" key={binary.name}>
          <h2>
            <code>{binary.name}</code> was not found
          </h2>
          <p>binnacle looks only in these paths:</p>
          <ul>
            {binary.searched.map((candidate) => (
              <li key={candidate}>
                <code>{candidate}</code>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p>{SETUP_NEXT_STEP}</p>
      <button type="button" className="btn-ui" onClick={onQuit}>
        Quit binnacle
      </button>
    </main>
  );
}
