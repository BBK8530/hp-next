declare module 'bwip-js' {
  const bwipjs: {
    toSVG(options: Record<string, unknown>): string;
    toBuffer(options: Record<string, unknown>): Uint8Array;
    symbolList(): string[];
  };
  export default bwipjs;
}
