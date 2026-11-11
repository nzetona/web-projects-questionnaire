export interface PdfRenderer {
  render(html: string): Promise<Uint8Array>;
}
