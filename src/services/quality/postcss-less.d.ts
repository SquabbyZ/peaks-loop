declare module 'postcss-less' {
  import type { Root } from 'postcss';
  const syntax: {
    parse: (css: string, opts?: { from?: string }) => Root;
    stringify: (node: Root) => string;
  };
  export default syntax;
}
