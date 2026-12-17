/** Getting files from the user's computer, and giving them back as downloads. */

export interface PickOptions {
  multiple?: boolean;
  folder?: boolean;
  /** File name extensions, without the dot. */
  extensions?: string[];
}

/** Show the browser's file picker. Empty when cancelled. */
export function pickFiles({ multiple = false, folder = false, extensions = [] }: PickOptions): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    input.webkitdirectory = folder;
    input.accept = extensions.map((e) => `.${e}`).join(',');
    input.hidden = true;
    const done = () => {
      input.remove();
      resolve([...(input.files ?? [])]);
    };
    input.addEventListener('change', done);
    input.addEventListener('cancel', done);
    document.body.append(input); // Safari forgets inputs that are not in the page
    input.click();
  });
}

export function download(name: string, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
