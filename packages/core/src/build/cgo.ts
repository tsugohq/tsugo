import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** A package that needs C, and the libraries that come with it. */
export type InC = { name: string; libraries: string[] }

type Env = Record<string, string | undefined>

/** One line for each package: its name, the folder of its module, and the flags of the linker. The standard library works without C. */
const FORMAT = '{{if and (not .Standard) .CgoFiles}}{{.ImportPath}}\t{{with .Module}}{{.Dir}}{{end}}{{range .CgoLDFLAGS}}\t{{.}}{{end}}{{end}}'

/** The packages of the Go program that need C. An error is for the compiler, which has the better message. */
export async function packagesInC(root: string, main: string, env: Env): Promise<InC[]> {
  const text = await read(root, ['list', '-deps', '-f', FORMAT, main], { ...env, CGO_ENABLED: '1' })

  return text.split('\n').filter(Boolean).map(line => {
    const [name, module, ...flags] = line.split('\t')

    return { name: name!, libraries: module ? librariesOf(module, flags) : [] }
  })
}

/** Why this computer cannot compile them, or nothing. */
export async function whyWithoutC(root: string, target: string | undefined, env: Env): Promise<string | undefined> {
  // With CC, the person has a compiler for the other computer.
  if (target && !env.CC) return `Only a computer of the same kind can compile that. Build on ${target}, for example in its Dockerfile.`

  const compiler = (await read(root, ['env', 'CC'], env)).trim().split(' ')[0]

  if (compiler && Bun.which(compiler)) return

  return `This computer has no C compiler (${compiler || 'gcc'}). In Debian: apt-get install gcc libc6-dev`
}

/** The program finds the libraries in lib/, next to it. */
export function rpathOf(system: string): string {
  return `-extldflags=-Wl,-rpath,${system === 'darwin' ? '@loader_path' : '$ORIGIN'}/lib`
}

export function copyLibraries(packages: InC[], folder: string): void {
  const files = packages.flatMap(({ libraries }) => libraries)

  if (!files.length) return

  mkdirSync(folder, { recursive: true })

  for (const file of files) cpSync(file, join(folder, file.slice(file.lastIndexOf('/') + 1)), { dereference: true })
}

/** The shared libraries that are in the module itself. The ones of the system, such as libz, are in the image. */
function librariesOf(module: string, flags: string[]): string[] {
  const folders = valuesOf('-L', flags).filter(folder => folder.startsWith(`${module}/`) && existsSync(folder))
  const names = valuesOf('-l', flags)

  return folders.flatMap(folder => readdirSync(folder).filter(file => names.some(name => isLibrary(file, name))).map(file => join(folder, file)))
}

/** libx.so, libx.so.1, libx.dylib and libx.1.dylib are the library x. */
function isLibrary(file: string, name: string): boolean {
  const rest = file.startsWith(`lib${name}.`) ? file.slice(name.length + 3) : ''

  return /^\.so(\.\d+)*$|^(\.\d+)*\.dylib$/.test(rest)
}

/** "-L/a" and "-L", "/a" are the same. */
function valuesOf(flag: string, flags: string[]): string[] {
  return flags.flatMap((text, i) => (text === flag ? (flags[i + 1] ?? []) : text.startsWith(flag) ? text.slice(flag.length) : []))
}

async function read(cwd: string, args: string[], env: Env): Promise<string> {
  const child = Bun.spawn(['go', ...args], { cwd, env, stdout: 'pipe', stderr: 'ignore' })
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited])

  return code ? '' : text
}
