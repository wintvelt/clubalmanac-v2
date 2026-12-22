// Ligt onder een scherm van de groep alleen Mijn groepen ("index")? Dat gebeurt
// op het web na herladen of een directe link: het scherm ertussen ontbreekt.
export function backSkipsParent(input: { os: string; below: string | undefined }): boolean {
  return input.os === "web" && (input.below === undefined || input.below === "index");
}
