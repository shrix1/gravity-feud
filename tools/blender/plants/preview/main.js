import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'; import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { leafMaterial, barkMaterial, impostorMaterial, sunView } from './materials.js';
const R = new THREE.WebGPURenderer( { antialias: true } ); await R.init(); R.setPixelRatio( devicePixelRatio ); R.setSize( innerWidth, innerHeight ); document.body.append( R.domElement );
R.toneMapping = THREE.AgXToneMapping; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap;
const ktx = new KTX2Loader().setTranscoderPath( '/three/examples/jsm/libs/basis/' ).detectSupport( R ), gltf = new GLTFLoader().setMeshoptDecoder( MeshoptDecoder ).setKTX2Loader( ktx ), tl = new THREE.TextureLoader();
const TEX = {}, GEO = {}, MAT = {}, TRANS = window.TRANS = { fir: '#7fa016', pine: '#8a9a1e', under: '#8fae3a', dead: '#000000' };
const tex = ( u, srgb, wrap ) => TEX[ u ] ??= ( u.endsWith( 'ktx2' ) ? ktx : tl ).loadAsync( u ).then( t => { t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; if ( wrap ) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if ( ! u.endsWith( 'ktx2' ) ) t.flipY = false; t.needsUpdate = true; return t; } );
async function material( name, ex ) {
	const k = name + ex.family; if ( MAT[ k ] ) return MAT[ k ]; const A = '/assets/', T = { color: await tex( A + ex.color, 1, name === 'bark' ), normal: await tex( A + ex.normal, 0, name === 'bark' ) }; if ( ex.orm ) T.orm = await tex( A + ex.orm, 0, 1 );
	return MAT[ k ] = name === 'leaf' ? leafMaterial( T, TRANS[ ex.family ] ) : barkMaterial( T, { moss: ex.family === 'pine' ? .5 : .75 } );
}
window.model = async function ( url ) {
	return GEO[ url ] ??= gltf.loadAsync( url ).then( async g => { const lods = {}; g.scene.updateMatrixWorld( true );
		for ( const n of [ 'LOD0', 'LOD1', 'LOD2' ] ) { const o = g.scene.getObjectByName( n ); if ( ! o ) continue; const parts = []; const ms = []; o.traverse( m => { if ( m.isMesh ) ms.push( m ); } );
			for ( const m of ms ) parts.push( { geo: m.geometry, mat: await material( m.material.name, m.material.userData ), name: m.material.name, alphaTest: m.material.alphaTest, side: m.material.side, matrix: m.matrixWorld.clone(), type: Object.fromEntries( Object.entries( m.geometry.attributes ).map( ( [ k, a ] ) => [ k, a.array.constructor.name + a.itemSize ] ) ) } ); lods[ n ] = parts; }
		return lods; } );
};
const rng = s => () => ( s = Math.imul( s ^ s >>> 15, 2246822519 ) + 0x9e3779b9 | 0, ( ( s ^ s >>> 13 ) >>> 0 ) / 4294967296 );
window.scene = async function ( J ) {
	const S = new THREE.Scene(), sky = new THREE.Color( J.sky || 0xb4c4cf ); S.background = sky; if ( J.fog !== 0 ) S.fog = new THREE.FogExp2( sky, J.fog || .006 );
	const cam = new THREE.PerspectiveCamera( J.fov || 60, innerWidth / innerHeight, .1, 2000 ); cam.position.set( ...( J.cam || [ 0, 1.6, 10 ] ) ); cam.lookAt( ...( J.at || [ 0, 2, 0 ] ) );
	const el = ( J.el ?? 34 ) * Math.PI / 180, az = ( J.az ?? 180 ) * Math.PI / 180, L = new THREE.Vector3( Math.sin( az ) * Math.cos( el ), Math.sin( el ), Math.cos( az ) * Math.cos( el ) );   // az 180 = sun at -Z
	const sun = new THREE.DirectionalLight( 0xfff0d8, J.sun ?? 5 ), sr = J.sr || 40, c = new THREE.Vector3( ...( J.sc || J.at || [ 0, 0, 0 ] ) ); sun.position.copy( c ).addScaledVector( L, 120 ); sun.target.position.copy( c ); sun.castShadow = J.shadow !== 0; sun.shadow.mapSize.setScalar( 4096 ); Object.assign( sun.shadow.camera, { left: - sr, right: sr, top: sr, bottom: - sr, near: 1, far: 300 } ); sun.shadow.bias = - .0004; sun.shadow.normalBias = .03; sun.shadow.radius = 2;
	cam.updateMatrixWorld(); sunView.value.copy( L ).transformDirection( cam.matrixWorldInverse );
	S.add( sun, sun.target, new THREE.HemisphereLight( 0xcfe0ee, 0x4a4632, J.amb ?? 1.7 ) ); R.toneMappingExposure = J.exp ?? 1.05;
	if ( J.ground !== 0 ) { const g = '/scr/src/forest_leaves_04/', d = await tex( g + 'diffuse.jpg', 1, 1 ), n = await tex( g + 'normal_gl.jpg', 0, 1 ), m = new THREE.MeshStandardNodeMaterial( { roughness: .9 } ); const u = TSL.positionWorld.xz.div( 1.7 ); m.colorNode = TSL.texture( d, u ).rgb.mul( TSL.texture( d, u.mul( .13 ) ).g.mul( 2.2 ).clamp( .5, 1.4 ) ); const e = new THREE.Mesh( new THREE.PlaneGeometry( 900, 900 ).rotateX( - Math.PI / 2 ), m ); e.receiveShadow = true; S.add( e ); }
	const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3( 0, 1, 0 ), v = new THREE.Vector3(), s = new THREE.Vector3(), groups = {}; let tris = 0, draws = 0;
	const items = [ ...( J.items || [] ) ];
	if ( J.forest ) { const F = J.forest, r = rng( F.seed || 5 ), P = []; for ( let t = 0; t < 60000 && P.length < F.n; t ++ ) { const x = ( r() - .5 ) * F.w, z = ( r() - .5 ) * F.d + ( F.z || 0 ); if ( Math.abs( x - ( F.path ? Math.sin( z * .05 ) * 3 : 0 ) ) < ( F.path || 0 ) ) continue; const k = F.mix[ Math.floor( r() * F.mix.length ) ], gap = F.gap || 2.6; if ( P.some( o => ( o.x - x ) ** 2 + ( o.z - z ) ** 2 < gap * gap ) ) continue; const o = { id: k, x, z, yaw: r() * 6.28, s: .85 + r() * .3 }; P.push( o ); items.push( o ); }
		if ( F.under ) for ( let i = 0; i < F.under.n; i ++ ) { const x = ( r() - .5 ) * F.under.w, z = ( r() - .5 ) * F.under.d + ( F.under.z || 0 ); if ( Math.abs( x - ( F.path ? Math.sin( z * .05 ) * 3 : 0 ) ) < ( F.path || 0 ) * .55 ) continue; items.push( { id: F.under.mix[ Math.floor( r() * F.under.mix.length ) ], x, z, yaw: r() * 6.28, s: .8 + r() * .45 } ); } }
	const man = J.man || []; const rec = id => man.find( e => e.id === id );
	for ( const o of items ) { const e = rec( o.id ), d = Math.hypot( o.x - cam.position.x, o.z - cam.position.z ), sw = J.sw || e?.switch || [ 18, 42, 75 ]; let l = o.lod ?? ( d < sw[ 0 ] ? 0 : d < sw[ 1 ] ? 1 : d < sw[ 2 ] ? 2 : 3 ); if ( l === 3 && ! e?.imp ) l = 2; ( groups[ o.id + '|' + l ] ??= [] ).push( o ); }
	for ( const [ k, l ] of Object.entries( groups ) ) { const [ id, lod ] = k.split( '|' );
		if ( lod === '3' ) { const e = rec( id ), I = e.imp, A = '/assets/'; const T = { color: await tex( A + I.color, 1 ), normal: await tex( A + I.normal, 0 ), y0: I.y0, pos: new THREE.InstancedBufferAttribute( new Float32Array( l.flatMap( o => [ o.x, o.y || 0, o.z, o.s || 1 ] ) ), 4 ), yaw: new THREE.InstancedBufferAttribute( new Float32Array( l.flatMap( o => [ o.yaw || 0, 0 ] ) ), 2 ) }; const g = new THREE.PlaneGeometry( 1, 1 ).translate( 0, .5, 0 ), m = new THREE.Mesh( g, impostorMaterial( T, I.w, I.h, e.translucency, I.views ) ); const uvA = g.attributes.uv; for ( let i = 0; i < uvA.count; i ++ ) uvA.setY( i, 1 - uvA.getY( i ) ); m.count = l.length; m.frustumCulled = false; m.receiveShadow = true; S.add( m ); tris += 2 * l.length; draws ++; continue; }
		const e = rec( id ), md = await model( J.raw ? `/scr/work/glb/${ id }.glb` : '/assets/' + e.file );
		for ( const p of md[ 'LOD' + lod ] ) { const m = new THREE.InstancedMesh( p.geo, p.mat, l.length ); l.forEach( ( o, i ) => m.setMatrixAt( i, M.compose( v.set( o.x, o.y || 0, o.z ), q.setFromAxisAngle( up, o.yaw || 0 ), s.setScalar( o.s || 1 ) ).multiply( p.matrix ) ) ); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; S.add( m ); tris += p.geo.index.count / 3 * l.length; draws ++; } }
	document.getElementById( 't' ).textContent = J.title || ''; await R.compileAsync( S, cam ); for ( let i = 0; i < 3; i ++ ) { R.render( S, cam ); await new Promise( r => requestAnimationFrame( r ) ); }
	return { tris: Math.round( tris ), draws, items: items.length, backend: R.backend.constructor.name };
};
window.ready = true;
