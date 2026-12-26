/** Choose a file icon from the filename when archive MIME types are generic. */
export function posterFileIcon(name: string, type = ""): string {
  if (/\.pdf$/i.test(name) || type === "application/pdf")
    return "i-vscode-icons-file-type-pdf2";
  if (
    /\.(png|jpe?g|gif|webp|tiff?|bmp|svg)$/i.test(name) ||
    type.startsWith("image/")
  )
    return "i-lucide-file-image";
  if (/\.(xlsx?|xlsm|csv|tsv)$/i.test(name)) return "i-lucide-file-spreadsheet";
  if (/\.(zip|7z|rar|tar|gz)$/i.test(name)) return "i-lucide-file-archive";

  return "i-lucide-file";
}
