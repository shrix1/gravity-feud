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
	const m = MAT[ k ] = name === 'leaf' ? leafMaterial( T, TRANS[ ex.family ] ) : barkMaterial( T, { moss: ex.family === 'pine' ? .5 : ( ex.family === 'dead' || ex.family === 'desert' ) ? 0 : .75 } ); m.userData.T = T; if ( name === 'bark' ) m.userData.albedo = m.colorNode; return m;
}
window.model = async function ( url ) {
	return GEO[ url ] ??= gltf.loadAsync( url ).then( async g => { const lods = {}; g.scene.updateMatrixWorld( true );
		for ( const n of [ 'LOD0', 'LOD1', 'LOD2' ] ) { const o = g.scene.getObjectByName( n ); if ( ! o ) continue; const parts = []; const ms = []; o.traverse( m => { if ( m.isMesh ) ms.push( m ); } );
			for ( const m of ms ) parts.push( { geo: m.geometry, mat: await material( m.material.name, m.material.userData ), name: m.material.name, alphaTest: m.material.alphaTest, side: m.material.side, matrix: m.matrixWorld.clone(), type: Object.fromEntries( Object.entries( m.geometry.attributes ).map( ( [ k, a ] ) => [ k, a.array.constructor.name + a.itemSize ] ) ) } ); lods[ n ] = parts; }
		return lods; } );
};
const rng = s => () => ( s = Math.imul( s ^ s >>> 15, 2246822519 ) + 0x9e3779b9 | 0, ( ( s ^ s >>> 13 ) >>> 0 ) / 4294967296 );
window.scene = async function ( J ) {
	const hgt = ( x, z ) => J.slope ? Math.max( 0, - z - J.slope[ 0 ] ) * J.slope[ 1 ] * ( 1 + .25 * Math.sin( x * .012 ) ) + 3 * Math.sin( x * .03 ) * Math.min( 1, Math.max( 0, - z - J.slope[ 0 ] ) * .02 ) : 0;
	const S = new THREE.Scene(), sky = new THREE.Color( J.sky || 0xb4c4cf ); S.background = sky; if ( J.fog !== 0 ) S.fog = new THREE.FogExp2( sky, J.fog || .006 );
	const cam = new THREE.PerspectiveCamera( J.fov || 60, innerWidth / innerHeight, .1, 2000 ); cam.position.set( ...( J.cam || [ 0, 1.6, 10 ] ) ); cam.lookAt( ...( J.at || [ 0, 2, 0 ] ) );
	const el = ( J.el ?? 34 ) * Math.PI / 180, az = ( J.az ?? 180 ) * Math.PI / 180, L = new THREE.Vector3( Math.sin( az ) * Math.cos( el ), Math.sin( el ), Math.cos( az ) * Math.cos( el ) );   // az 180 = sun at -Z
	const sun = new THREE.DirectionalLight( 0xfff0d8, J.sun ?? 5 ), sr = J.sr || 40, c = new THREE.Vector3( ...( J.sc || J.at || [ 0, 0, 0 ] ) ); sun.position.copy( c ).addScaledVector( L, 120 ); sun.target.position.copy( c ); sun.castShadow = J.shadow !== 0; sun.shadow.mapSize.setScalar( 4096 ); Object.assign( sun.shadow.camera, { left: - sr, right: sr, top: sr, bottom: - sr, near: 1, far: 300 } ); sun.shadow.bias = - .0004; sun.shadow.normalBias = .03; sun.shadow.radius = 2;
	cam.updateMatrixWorld(); sunView.value.copy( L ).transformDirection( cam.matrixWorldInverse );
	S.add( sun, sun.target, new THREE.HemisphereLight( 0xcfe0ee, 0x4a4632, J.amb ?? 1.7 ) ); R.toneMappingExposure = J.exp ?? 1.05;
	if ( J.ground !== 0 ) { const g = '/scr/src/forest_leaves_04/', d = await tex( g + 'diffuse.jpg', 1, 1 ), n = await tex( g + 'normal_gl.jpg', 0, 1 ), m = new THREE.MeshStandardNodeMaterial( { roughness: .9 } ); const u = TSL.positionWorld.xz.div( 1.7 ); m.colorNode = TSL.texture( d, u ).rgb.mul( TSL.texture( d, u.mul( .13 ) ).g.mul( 2.2 ).clamp( .5, 1.4 ) ); const pg = new THREE.PlaneGeometry( 900, 1400, J.slope ? 90 : 1, J.slope ? 140 : 1 ).rotateX( - Math.PI / 2 ), pp = pg.attributes.position; for ( let i = 0; i < pp.count; i ++ ) pp.setY( i, hgt( pp.getX( i ), pp.getZ( i ) ) ); pg.computeVertexNormals(); const e = new THREE.Mesh( pg, m ); e.receiveShadow = true; S.add( e ); }
	const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3( 0, 1, 0 ), v = new THREE.Vector3(), s = new THREE.Vector3(), groups = {}; let tris = 0, draws = 0;
	const items = [ ...( J.items || [] ) ];
	if ( J.forest ) { const F = J.forest, r = rng( F.seed || 5 ), P = []; for ( let t = 0; t < 60000 && P.length < F.n; t ++ ) { const x = ( r() - .5 ) * F.w, z = ( r() - .5 ) * F.d + ( F.z || 0 ); if ( Math.abs( x - ( F.path ? Math.sin( z * .05 ) * 3 : 0 ) ) < ( F.path || 0 ) ) continue; const k = F.mix[ Math.floor( r() * F.mix.length ) ], gap = F.gap || 2.6; if ( P.some( o => ( o.x - x ) ** 2 + ( o.z - z ) ** 2 < gap * gap ) ) continue; const o = { id: k, x, z, y: hgt( x, z ), yaw: r() * 6.28, s: .8 + r() * .35 }; P.push( o ); items.push( o ); }
		if ( F.under ) for ( let i = 0; i < F.under.n; i ++ ) { const x = ( r() - .5 ) * F.under.w, z = ( r() - .5 ) * F.under.d + ( F.under.z || 0 ); if ( Math.abs( x - ( F.path ? Math.sin( z * .05 ) * 3 : 0 ) ) < ( F.path || 0 ) * .55 ) continue; items.push( { id: F.under.mix[ Math.floor( r() * F.under.mix.length ) ], x, z, yaw: r() * 6.28, s: .8 + r() * .45 } ); } }
	const man = J.man || []; const rec = id => man.find( e => e.id === id );
	for ( const o of items ) { const e = rec( o.id ), d = Math.hypot( o.x - cam.position.x, o.z - cam.position.z ), sw = J.sw || e?.switch || [ 18, 42, 75 ]; let l = o.lod ?? ( d < sw[ 0 ] ? 0 : d < sw[ 1 ] ? 1 : d < sw[ 2 ] ? 2 : 3 ); if ( l === 3 && ! e?.imp ) l = 2; ( groups[ o.id + '|' + l ] ??= [] ).push( o ); }
	for ( const [ k, l ] of Object.entries( groups ) ) { const [ id, lod ] = k.split( '|' );
		if ( lod === '3' ) { const e = rec( id ), I = e.imp, A = '/assets/'; const T = { color: await tex( A + I.color, 1 ), normal: await tex( A + I.normal, 0 ), y0: I.y0, pos: new THREE.InstancedBufferAttribute( new Float32Array( l.flatMap( o => [ o.x, o.y || 0, o.z, o.s || 1 ] ) ), 4 ), yaw: new THREE.InstancedBufferAttribute( new Float32Array( l.flatMap( o => [ o.yaw || 0, 0 ] ) ), 2 ) }; const g = new THREE.PlaneGeometry( 1, 1 ).translate( 0, .5, 0 ), m = new THREE.Mesh( g, impostorMaterial( T, I.w, I.h, e.translucency, I.views ) ); const uvA = g.attributes.uv; for ( let i = 0; i < uvA.count; i ++ ) uvA.setY( i, 1 - uvA.getY( i ) ); m.count = l.length; m.frustumCulled = false; m.receiveShadow = true; S.add( m ); tris += 2 * l.length; draws ++; continue; }
		const e = rec( id ), md = await model( J.raw ? `/scr/work/glb/${ id }.glb` : '/assets/' + e.file );
		for ( const p of md[ 'LOD' + lod ] ) { const m = new THREE.InstancedMesh( p.geo, p.mat, l.length ); l.forEach( ( o, i ) => m.setMatrixAt( i, M.compose( v.set( o.x, o.y || 0, o.z ), q.setFromAxisAngle( up, o.yaw || 0 ), s.setScalar( o.s || 1 ) ).multiply( p.matrix ) ) ); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; S.add( m ); tris += p.geo.index.count / 3 * l.length; draws ++; } }
	document.getElementById( 't' ).textContent = J.title || ''; await R.compileAsync( S, cam ); for ( let i = 0; i < 3; i ++ ) { R.render( S, cam ); await new Promise( r => requestAnimationFrame( r ) ); }
	return { tris: Math.round( tris ), draws, items: items.length, lods: Object.entries( groups ).reduce( ( a, [ k, l ] ) => ( a[ k.slice( - 1 ) ] += l.length, a ), [ 0, 0, 0, 0 ] ), backend: R.backend.constructor.name };
};
window.ready = true;
// ---- impostor baking: 8 orthographic views, 4x4 supersampled, returned as float averages (premultiplied by coverage)
window.bakeImpostor = async function ( url, lod, W = 256, H = 512, SS = 4, pad = 1.03 ) {
	const md = await model( url ), S = new THREE.Scene(), parts = md[ 'LOD' + lod ], box = new THREE.Box3(); let rad = 0;
	for ( const p of parts ) { p.geo.computeBoundingBox(); box.union( p.geo.boundingBox ); const a = p.geo.attributes.position; for ( let i = 0; i < a.count; i ++ ) rad = Math.max( rad, Math.hypot( a.getX( i ), a.getZ( i ) ) ); }
	const w = 2 * rad * pad, h = box.max.y * 1.015, cam = new THREE.OrthographicCamera( - w / 2, w / 2, h, 0, .1, 200 ), data = TSL.attribute( 'color', 'vec4' );
	const mk = ( p, normal ) => { const m = new THREE.MeshBasicNodeMaterial( { side: p.name === 'leaf' ? THREE.DoubleSide : THREE.FrontSide } ), src = p.mat, t = src.userData.T, uv = TSL.uv(); const c = TSL.texture( t.color, uv );
		if ( p.name === 'leaf' ) m.alphaTest = .4; const a = p.name === 'leaf' ? c.a : TSL.float( 1 );
		if ( normal ) { const n = src.normalNode.mul( .5 ).add( .5 ); m.colorNode = TSL.vec4( n, a ); m.fragmentNode = null; } else m.colorNode = TSL.vec4( p.name === 'leaf' ? c.rgb : ( src.userData.albedo || c.rgb ), a );
		m.fog = false; m.toneMapped = false; return m; };
	const mkAO = p => { const m = mk( p, false ), c = TSL.texture( p.mat.userData.T.color, TSL.uv() ); m.colorNode = TSL.vec4( TSL.vec3( data.b ), p.name === 'leaf' ? c.a : 1 ); return m; };
	const rt = new THREE.RenderTarget( W * SS, H * SS, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace, generateMipmaps: false } ), out = new Float32Array( 8 * W * H * 8 );   // rgb a nx ny nz ao
	const half = THREE.DataUtils.fromHalfFloat, tm = R.toneMapping, ms = parts.map( p => { const m = new THREE.Mesh( p.geo, null ); S.add( m ); return m; } ); R.toneMapping = THREE.NoToneMapping; const cc = R.getClearColor( new THREE.Color() ).clone(), ca = R.getClearAlpha(); R.setClearColor( 0x000000, 0 );
	for ( const pass of [ 0, 1, 2 ] ) { parts.forEach( ( p, i ) => ms[ i ].material = pass === 2 ? mkAO( p ) : mk( p, pass === 1 ) );
		for ( let k = 0; k < 8; k ++ ) { const y = k * Math.PI / 4; cam.position.set( Math.sin( y ) * 100, 0, Math.cos( y ) * 100 ); cam.lookAt( 0, 0, 0 ); cam.updateMatrixWorld(); R.setRenderTarget( rt ); R.clear(); R.render( S, cam );
			const px = await R.readRenderTargetPixelsAsync( rt, 0, 0, W * SS, H * SS ), isH = px instanceof Uint16Array, st = px.length / ( W * SS * H * SS ), f = v => isH ? half( v ) : v;
			for ( let j = 0; j < H * SS; j ++ ) for ( let i = 0; i < W * SS; i ++ ) { const o = ( j * W * SS + i ) * st; if ( f( px[ o + 3 ] ) < .3 ) continue; const q = ( ( ( j / SS ) | 0 ) * W * 8 + k * W + ( ( i / SS ) | 0 ) ) * 8;
				if ( pass === 0 ) { out[ q ] += f( px[ o ] ); out[ q + 1 ] += f( px[ o + 1 ] ); out[ q + 2 ] += f( px[ o + 2 ] ); out[ q + 3 ] += 1; } else if ( pass === 1 ) { out[ q + 4 ] += f( px[ o ] ) * 2 - 1; out[ q + 5 ] += f( px[ o + 1 ] ) * 2 - 1; out[ q + 6 ] += f( px[ o + 2 ] ) * 2 - 1; } else out[ q + 7 ] += f( px[ o ] ); } } }
	R.setRenderTarget( null ); R.toneMapping = tm; R.setClearColor( cc, ca ); rt.dispose(); let s = ''; const b = new Uint8Array( out.buffer ), C = 0x8000; for ( let i = 0; i < b.length; i += C ) s += String.fromCharCode.apply( null, b.subarray( i, i + C ) );
	return { w, h, ss: SS * SS, data: btoa( s ) };
};
// ---- contract check of every manifest entry
window.checkAll = async function ( man ) {
	const out = []; for ( const e of man ) { const bad = [], md = await model( '/assets/' + e.file ), row = { id: e.id, tris: [], mats: new Set() }, box = new THREE.Box3();
		for ( let l = 0; l < 3; l ++ ) { const ps = md[ 'LOD' + l ]; if ( ! ps ) { bad.push( 'no LOD' + l ); continue; } let t = 0; for ( const p of ps ) { t += p.geo.index.count / 3; row.mats.add( p.name ); row.layout = JSON.stringify( p.type );
			const c = p.geo.attributes.color; if ( ! c ) bad.push( 'no color' ); else { let lo = 1, hi = 0, w = 0; for ( let i = 0; i < c.count; i ++ ) { lo = Math.min( lo, c.getZ( i ) ); hi = Math.max( hi, c.getZ( i ) ); w = Math.max( w, c.getX( i ) ); } if ( hi - lo < .05 && c.count > 40 ) bad.push( `flat AO L${ l } ${ p.name }` ); if ( p.name === 'leaf' && ( w < .4 && ! /debris|snag/.test( e.id ) ) ) bad.push( `weak wind ${ w.toFixed( 2 ) }` ); }
			if ( p.name === 'leaf' && ( Math.abs( p.alphaTest - .4 ) > .01 || p.side !== THREE.DoubleSide ) ) bad.push( 'leaf flags' ); if ( ! p.matrix.equals( new THREE.Matrix4() ) ) bad.push( 'node transform' );
			const n = p.geo.attributes.normal; for ( let i = 0; i < n.count; i += 7 ) { const q = Math.hypot( n.getX( i ), n.getY( i ), n.getZ( i ) ); if ( ! ( q > .9 && q < 1.1 ) ) { bad.push( 'normal length ' + q ); break; } }
			if ( l === 0 ) { p.geo.computeBoundingBox(); box.union( p.geo.boundingBox ); } } row.tris.push( t ); if ( t !== e.lods[ l ] ) bad.push( `tris ${ t } != ${ e.lods[ l ] }` ); }
		row.y = [ + box.min.y.toFixed( 2 ), + box.max.y.toFixed( 2 ) ]; if ( Math.abs( box.max.y - e.height ) > .02 ) bad.push( 'height' ); row.mats = [ ...row.mats ].join( '+' ); row.tex = Object.values( TEX ).length; row.bad = bad; out.push( row ); }
	const tx = {}; for ( const [ u, p ] of Object.entries( TEX ) ) { const t = await p; tx[ u.split( '/' ).pop() ] = `${ t.image.width }x${ t.image.height } mips ${ t.mipmaps?.length } fmt ${ t.format } ${ t.colorSpace || 'linear' }`; } return { out, tx };
};
