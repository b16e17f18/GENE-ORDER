// The directory handle stays in this editor session. Writes use the browser's file permissions.
const goeAnimationImages = (() => {
  let directory;
  let fileNames = [];
  const saved = new Map();
  let busy = false;

  async function connect(pickDirectory) {
    if (busy) throw Error('進行中の操作が完了するまでお待ちください。');
    busy = true;
    try {
      const root = await pickDirectory({ id: 'gene-order-project', mode: 'readwrite' });
      let images;
      try {
        await root.getFileHandle('GO_Editor.html');
        await (await root.getDirectoryHandle('data')).getFileHandle('animation.csv');
        images = await (await root.getDirectoryHandle('asset')).getDirectoryHandle('battle-animation');
      } catch (error) {
        if (['NotFoundError', 'TypeMismatchError'].includes(error.name)) {
          throw Error('GO_Editor.html と asset/battle-animation がある GENE ORDER フォルダを選択してください。');
        }
        throw error;
      }
      const names = [];
      for await (const entry of images.values()) {
        if (entry.kind === 'file' && goMoveAnimationImagePath(entry.name)) names.push(entry.name);
      }
      for (const image of saved.values()) URL.revokeObjectURL(image.url);
      saved.clear();
      fileNames = names;
      directory = images;
      return root.name;
    } finally {
      busy = false;
    }
  }

  async function dimensions(file) {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
    const ascii = new TextDecoder('ascii');
    const webp = ascii.decode(bytes.subarray(0, 4)) === 'RIFF' && ascii.decode(bytes.subarray(8, 12)) === 'WEBP';
    if (file.name.toLowerCase().endsWith('.png') ? !png : !webp) {
      throw Error('拡張子とファイルの画像形式が一致しません。');
    }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw Error();
      return { url, width: image.naturalWidth, height: image.naturalHeight };
    } catch {
      URL.revokeObjectURL(url);
      throw Error('画像の実寸を取得できません。');
    }
  }

  async function save(file, confirmOverwrite) {
    if (!directory) throw Error('先にGENE ORDERフォルダを選択してください。');
    if (busy) throw Error('進行中の操作が完了するまでお待ちください。');
    if (!goMoveAnimationImagePath(file.name)) throw Error('使用できるファイル名のPNGまたはWebPを選択してください。');
    busy = true;
    let image;
    let keepUrl = false;
    try {
      image = await dimensions(file);
      let handle;
      let name = file.name;
      try {
        handle = await directory.getFileHandle(name);
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error;
      }
      if (handle) {
        // Case-insensitive hosts may resolve a differently cased upload to an existing entry.
        for await (const entry of directory.values()) {
          if (entry.kind === 'file' && await handle.isSameEntry(entry)) {
            name = entry.name;
            break;
          }
        }
        if (!confirmOverwrite(name)) return null;
      } else {
        handle = await directory.getFileHandle(name, { create: true });
      }
      const writer = await handle.createWritable();
      try {
        await writer.write(file);
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
      }
      if (!fileNames.includes(name)) fileNames.push(name);
      if (saved.has(name)) URL.revokeObjectURL(saved.get(name).url);
      saved.set(name, image);
      keepUrl = true;
      return { name, width: image.width, height: image.height };
    } finally {
      if (image && !keepUrl) URL.revokeObjectURL(image.url);
      busy = false;
    }
  }

  return {
    connect, save, isConnected: () => Boolean(directory), names: () => fileNames.slice(),
    previewUrl: asset => saved.get(asset.fileName)?.url ?? asset.path,
  };
})();
