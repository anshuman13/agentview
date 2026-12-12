import { type Diagnostic, linter, lintGutter } from '@codemirror/lint';
import { ViewPlugin } from '@codemirror/view';
import { tsProblems } from '../commands';
import { formatTarget } from '../save/format';
import { offsetOf, requestLintText } from '../ts/tsApi';
import { isDocPath } from '../../fileApi';
import { markdownProblems } from '../markdown/markdownAuthoring';
import { cssVarProblems, isCssFile } from '../css/cssVars';
import { jsonSchemaProblems } from '../json/jsonSchema';
import { isJson, jsonProblems } from './jsonLint';
import { lintProblems, setFileProblems } from './problemStore';

const diagnostics = linter(
  async (view) => {
    const doc = view.state.doc;
    const target = view.state.facet(formatTarget);
    if (!target) return [];
    const text = doc.toString();
    const problems = [
      ...jsonProblems(target.path, text),
      ...(await jsonSchemaProblems(target.path, text)),
      ...(await markdownProblems(target.path, text)),
      ...(await cssVarProblems(target.path, text)),
      ...(isDocPath(target.path) ? [] : lintProblems(target.path, await requestLintText(target, text))),
    ];
    setFileProblems(target.path, problems);
    const count = (s: string) => problems.filter((d) => d.severity === s).length;
    tsProblems.set({ view, errors: count('error'), warnings: count('warning') });
    return problems.map(
      (d): Diagnostic => ({
        from: offsetOf(doc, d.line, d.col),
        to: offsetOf(doc, d.endLine, d.endCol),
        severity: d.severity,
        message: d.message,
        source: d.source,
      }),
    );
  },
  { delay: 750 },
);

const untrack = ViewPlugin.define((view) => ({
  destroy: () => {
    if (tsProblems.get()?.view === view) tsProblems.set(null);
  },
}));

// Squiggles, Problems rows and status bar counts for JSON (parse errors, schema checks, Biome), Markdown (link checks) and CSS
// (undefined custom properties) files;
// TypeScript and Python files get theirs from tsFeatures.
export const fileLinter = (path: string) =>
  isJson(path) || isDocPath(path) || isCssFile(path) ? [diagnostics, lintGutter(), untrack] : [];
