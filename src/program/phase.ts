/** Where the program is on its way from "nobody there" to "it was a good talk". */
export type Phase =
  /** Nothing is going on. After a failed attempt, `problem` says why. */
  | { readonly name: "start"; readonly problem?: string }
  | { readonly name: "connecting" }
  /** The friend can enter the phrase now. */
  | { readonly name: "waiting"; readonly phrase: string }
  | { readonly name: "open"; readonly interrupted: boolean }
  /** `filesDeleted` comes a moment later, once it is known. */
  | { readonly name: "ended"; readonly because: string; readonly filesDeleted?: boolean }
