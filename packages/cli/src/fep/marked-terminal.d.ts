declare module "marked-terminal" {
  import type { MarkedExtension, Renderer, Tokens } from "marked";

  export function markedTerminal(options?: {
    paragraph?: (text: string) => string;
    showSectionPrefix?: boolean;
  }): Omit<MarkedExtension, "renderer"> & {
    renderer: {
      blockquote(this: Renderer, token: Tokens.Blockquote): string;
      heading(this: Renderer, token: Tokens.Heading): string;
    };
  };
}
