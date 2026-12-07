import type { BinaryView } from '../../shared/ipc.ts';

export const REQUIRED_BINARIES = ['claude', 'keel'] as const;

export function missingRequiredBinaries(binaries: readonly BinaryView[]): BinaryView[] {
  return binaries.filter((binary) => (REQUIRED_BINARIES as readonly string[]).includes(binary.name) && binary.path === null);
}

export function SetupScreen({ missing }: { missing: BinaryView[] }) {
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
      <p>Install it in one of these paths, then reopen binnacle.</p>
    </main>
  );
}
