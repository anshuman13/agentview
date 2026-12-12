import type { Schema } from './jsonSchema';

const str = (description: string): Schema => ({ type: 'string', description });
const bool = (description: string): Schema => ({ type: 'boolean', description });
const strings = (description: string): Schema => ({ type: 'array', items: { type: 'string' }, description });
const stringMap = (description: string): Schema => ({
  type: 'object',
  additionalProperties: { type: 'string' },
  description,
});
const oneOf = (description: string, values: string[]): Schema => ({ type: 'string', enum: values, description });

// The common package.json keys; other keys are allowed, since tools add their own.
export const packageJsonSchema: Schema = {
  type: 'object',
  properties: {
    name: str('The name of the package.'),
    version: str('Version must be parseable by node-semver.'),
    description: str('A short description of the package.'),
    private: bool('If true, the package manager refuses to publish it.'),
    type: oneOf('How .js files are loaded: as ES modules or CommonJS.', ['module', 'commonjs']),
    main: str('The entry point of the package.'),
    module: str('The ES module entry point.'),
    types: str('The bundled type declarations.'),
    bin: { type: ['string', 'object'], description: 'Executables to install on the PATH.' },
    exports: { type: ['string', 'object', 'array'], description: 'The entry points of the package, by condition.' },
    files: strings('The files to include when the package is published.'),
    scripts: stringMap('Script commands run with `run <name>`.'),
    dependencies: stringMap('Packages needed at run time, with their version ranges.'),
    devDependencies: stringMap('Packages needed only to develop and test.'),
    peerDependencies: stringMap('Packages the host project must provide.'),
    optionalDependencies: stringMap('Packages that may fail to install.'),
    workspaces: { type: ['array', 'object'], items: { type: 'string' }, description: 'Folders of workspace packages.' },
    engines: stringMap('The runtime versions the package works with.'),
    license: str('The license identifier, such as MIT.'),
    author: { type: ['string', 'object'], description: 'The person who wrote the package.' },
    repository: { type: ['string', 'object'], description: 'Where the source code lives.' },
    keywords: strings('Words that help people find the package.'),
    packageManager: str('The package manager and version this project uses.'),
  },
};

const target = ['es5', 'es2015', 'es2016', 'es2017', 'es2018', 'es2019', 'es2020', 'es2021', 'es2022', 'es2023'];

// The common tsconfig.json keys; compilerOptions allows options this list does not name.
export const tsconfigSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    $schema: str('The JSON schema of this file.'),
    extends: { type: ['string', 'array'], description: 'Config files to inherit settings from.' },
    files: strings('Files to include in the program.'),
    include: strings('Glob patterns of files to include in the program.'),
    exclude: strings('Glob patterns of files to leave out of include.'),
    references: { type: 'array', description: 'Projects this project depends on.' },
    compileOnSave: bool('Emit files when they are saved.'),
    watchOptions: { type: 'object', description: 'Settings for watch mode.' },
    typeAcquisition: { type: 'object', description: 'Automatic type acquisition for JavaScript projects.' },
    compilerOptions: {
      type: 'object',
      description: 'Settings for the TypeScript compiler.',
      properties: {
        target: { type: 'string', enum: [...target, 'esnext'], description: 'The JavaScript version to emit.' },
        module: oneOf('The module system of the emitted code.', [
          'commonjs',
          'es2015',
          'es2020',
          'es2022',
          'esnext',
          'node16',
          'nodenext',
          'preserve',
        ]),
        moduleResolution: oneOf('How imports are resolved to files.', ['node10', 'node16', 'nodenext', 'bundler']),
        lib: strings('Library declaration files to include, such as dom or es2022.'),
        jsx: oneOf('How JSX is emitted.', ['preserve', 'react', 'react-jsx', 'react-jsxdev', 'react-native']),
        strict: bool('Enable all strict type checks.'),
        noEmit: bool('Do not emit output files.'),
        outDir: str('The folder for emitted files.'),
        rootDir: str('The root folder of the input files.'),
        baseUrl: str('The base folder for non-relative module names.'),
        paths: { type: 'object', description: 'Import path aliases, relative to baseUrl.' },
        types: strings('Type packages to include without an import.'),
        declaration: bool('Emit .d.ts files.'),
        sourceMap: bool('Emit .map files.'),
        allowJs: bool('Allow JavaScript files in the program.'),
        checkJs: bool('Report errors in JavaScript files.'),
        esModuleInterop: bool('Emit helpers for importing CommonJS modules.'),
        skipLibCheck: bool('Skip type checking of declaration files.'),
        resolveJsonModule: bool('Allow importing .json files.'),
        isolatedModules: bool('Ensure each file can be transpiled on its own.'),
        verbatimModuleSyntax: bool('Keep imports and exports exactly as written, except type-only ones.'),
        noUnusedLocals: bool('Report unused local variables.'),
        noUnusedParameters: bool('Report unused parameters.'),
        noFallthroughCasesInSwitch: bool('Report switch cases that fall through.'),
        noUncheckedIndexedAccess: bool('Add undefined to the type of indexed access.'),
        allowImportingTsExtensions: bool('Allow imports to name .ts files.'),
        composite: bool('Enable project references for this project.'),
        incremental: bool('Save build info to speed up later builds.'),
      },
    },
  },
};

// The built-in schema for a path, when the file names none itself.
export function builtinSchema(path: string): Schema | null {
  if (/(^|\/)package\.json$/.test(path)) return packageJsonSchema;
  if (/(^|\/)tsconfig[^/]*\.json$/.test(path)) return tsconfigSchema;
  return null;
}
