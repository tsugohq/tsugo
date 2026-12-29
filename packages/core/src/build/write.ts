/** An editor reads the files of .tsugo/, so they change only when their text changes. */
export async function writeChanged(path: string, text: string) {
  const file = Bun.file(path)

  if ((await file.exists()) && (await file.text()) === text) return

  await Bun.write(path, text)
}
