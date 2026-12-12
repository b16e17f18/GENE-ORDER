import test from 'node:test';
import assert from 'node:assert/strict';
import {imageGeometry} from '../test-support/image-geometry.mjs';
test('sprite metadata reads a known PNG header without deriving dimensions from the filename',()=>{
 const bytes=Buffer.from('89504e470d0a1a0a0000000d4948445200000686000003ad','hex');assert.deepEqual(imageGeometry(bytes),{format:'png',width:1670,height:941});
});
test('lossless WebP dimensions use the compressed header, not PNG byte offsets',()=>{
 const fixtures=[['5249464608c80e00574542505650384cfcc70e002fd709ec',2520,945],['524946467e210000574542505650384c712100002f4fc554',1360,340]];
 for(const [hex,width,height]of fixtures){const header=Buffer.from(hex,'hex'),bytes=Buffer.alloc(header.readUInt32LE(4)+8);header.copy(bytes);assert.deepEqual(imageGeometry(bytes),{format:'webp',width,height});}
});
test('sprite metadata rejects missing, unsupported, truncated and zero-size image headers',()=>{
 for(const bytes of [Buffer.alloc(0),Buffer.from('not an image'),Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000','hex'),Buffer.from('5249464608c80e00574542505650384cfcc70e002fd709ec','hex')])assert.throws(()=>imageGeometry(bytes));
});
