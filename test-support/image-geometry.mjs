// Read browser-supported sprite metadata without relying on a filename extension.
export function imageGeometry(bytes) {
  if(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString('ascii',12,16)==='IHDR'){
    const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);if(width&&height)return {format:'png',width,height};
  }
  if(bytes.length>=30&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&bytes.readUInt32LE(4)+8<=bytes.length){
    for(let offset=12;offset+8<=bytes.length;){const kind=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4),p=offset+8;if(p+size>bytes.length)break;
      if(kind==='VP8L'&&size>=5&&bytes[p]===47){const bits=bytes.readUInt32LE(p+1);if((bits>>>29)===0)return {format:'webp',width:(bits&16383)+1,height:((bits>>>14)&16383)+1};}
      if(kind==='VP8X'&&size>=10)return {format:'webp',width:bytes.readUIntLE(p+4,3)+1,height:bytes.readUIntLE(p+7,3)+1};
      if(kind==='VP8 '&&size>=10&&bytes.toString('hex',p+3,p+6)==='9d012a')return {format:'webp',width:bytes.readUInt16LE(p+6)&16383,height:bytes.readUInt16LE(p+8)&16383};
      offset=p+size+(size%2);
    }
  }
  throw Error('Unsupported or invalid PNG/WebP image header');
}
