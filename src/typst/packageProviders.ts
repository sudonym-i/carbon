/**
 * Compiler plugins that serve Typst Universe packages from ./packages. Kept
 * apart from packages.ts so code that only lists cached packages (the lookup
 * panel) does not pull typst.ts into the main bundle.
 */
import { MemoryAccessModel } from '@myriaddreamin/typst.ts';
import { TypstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import { pullSync } from './packages.ts';

/** Compiler plugins to pass to `$typst.use(...)`. */
export function packageProviders() {
  const am = new MemoryAccessModel();
  return [TypstSnippet.withAccessModel(am), TypstSnippet.fetchPackageBy(am, (spec) => (spec.namespace === 'preview' ? pullSync(spec.name, spec.version) : undefined))];
}
