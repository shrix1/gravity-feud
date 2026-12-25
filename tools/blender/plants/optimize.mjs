// Step 8: work/glb/*.glb -> public/assets/{plants,trees}/*.glb with meshopt compression. Node transforms stay identity and every
// primitive of the whole set has the same vertex layout: POSITION f32x3, NORMAL i8n x3, TEXCOORD_0 f32x2, COLOR_0 u8n x4.
import { NodeIO, PropertyType } from '@gltf-transform/core'; import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'; import { quantize, reorder, prune, dedup } from '@gltf-transform/functions'; import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer'; import fs from 'node:fs'; import path from 'node:path';
const SRC = '/private/tmp/claude-501/s/528686449658/scratchpad/plants/work/glb', OUT = path.resolve( path.dirname( new URL( import.meta.url ).pathname ), '../../../public/assets' );
await MeshoptEncoder.ready; await MeshoptDecoder.ready; const io = new NodeIO().registerExtensions( ALL_EXTENSIONS ).registerDependencies( { 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder } ); let sum = 0;
for ( const f of process.argv.slice( 2 ).length ? process.argv.slice( 2 ).map( i => i + '.glb' ) : fs.readdirSync( SRC ).filter( f => f.endsWith( '.glb' ) ) ) {
	const d = await io.read( path.join( SRC, f ) ); await d.transform( quantize( { pattern: /^NORMAL$/, quantizeNormal: 8 } ), reorder( { encoder: MeshoptEncoder, target: 'size' } ) );
	d.createExtension( EXTMeshoptCompression ).setRequired( true ).setEncoderOptions( { method: EXTMeshoptCompression.EncoderMethod.QUANTIZE } );
	const o = path.join( OUT, f.startsWith( 'tree' ) ? 'trees' : 'plants', f ); fs.mkdirSync( path.dirname( o ), { recursive: true } ); await io.write( o, d ); const n = fs.statSync( o ).size; sum += n; console.log( f, ( n / 1024 ).toFixed( 1 ), 'KB' );
}
console.log( 'geometry total', ( sum / 1024 ).toFixed( 0 ), 'KB' );
