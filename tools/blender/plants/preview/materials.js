// Reference materials for the vegetation set (three.js 0.188, WebGPURenderer + TSL). COLOR_0 is data, never a tint.
import * as THREE from 'three/webgpu';
import { Fn, attribute, texture, uv, vec2, vec3, vec4, float, positionView, positionViewDirection, positionLocal, normalViewGeometry, uniform, mix, atan, floor, fract, round, cameraPosition, modelWorldMatrix, cameraViewMatrix, instanceIndex, varying, normalize, cross, sin, cos, positionGeometry, min, max, smoothstep, instancedBufferAttribute, screenCoordinate } from 'three/tsl';

const data = attribute( 'color', 'vec4' );   // R wind, G phase, B occlusion, A spare

// tangent-space normal map around the *unflipped* bent vertex normal; v runs down, the map is OpenGL (+Y up)
export const bentNormal = ( map, k, N = normalViewGeometry ) => Fn( () => {
	const nt = map.xyz.mul( 2 ).sub( 1 ), q0 = positionView.dFdx(), q1 = positionView.dFdy(), s0 = uv().dFdx(), s1 = uv().dFdy();
	const a = q1.cross( N ), b = N.cross( q0 ), T = a.mul( s0.x ).add( b.mul( s1.x ) ), B = a.mul( s0.y ).add( b.mul( s1.y ) );
	const s = max( T.dot( T ), B.dot( B ) ).max( 1e-12 ).inverseSqrt();
	return T.mul( s.mul( nt.x ).mul( k ) ).sub( B.mul( s.mul( nt.y ).mul( k ) ) ).add( N.mul( nt.z.max( .2 ) ) ).normalize();
} )();

const glow = ( rgb, c ) => vec3( new THREE.Color( c ) ).mul( rgb.dot( vec3( .25, .7, .05 ) ).mul( 9 ).clamp( .25, 1.5 ) );
// view-space sun direction (towards the sun), set by the page. The bent normals light a leaf as if it were seen from the
// lit side; when we look towards the sun we see its back, which passes less light and a yellower one.
export const sunView = uniform( new THREE.Vector3( 0, 1, 0 ) );
const seenFromBehind = c => c.mul( mix( vec3( .58, .66, .30 ), vec3( 1 ), smoothstep( - .75, .25, positionViewDirection.dot( sunView ) ) ) );
// a card seen edge-on turns into streaks: let it dissolve instead
const facing = () => smoothstep( .05, .22, positionView.dFdx().cross( positionView.dFdy() ).normalize().dot( positionViewDirection ).abs() );
export function leafMaterial( T, translucency, { normalScale = .55, alphaTest = .4 } = {} ) {
	const m = new THREE.MeshSSSNodeMaterial( { side: THREE.DoubleSide, roughness: .8, metalness: 0 } ), t = texture( T.color, uv() );
	m.colorNode = vec4( seenFromBehind( t.rgb ), t.a );   // alpha must come through colorNode: the shadow pass ignores opacityNode
	m.alphaTest = alphaTest; m.opacityNode = facing();   // camera pass only
	m.normalNode = bentNormal( texture( T.normal, uv() ), normalScale ); m.aoNode = data.b; m.specularIntensityNode = smoothstep( - .1, .6, positionViewDirection.dot( sunView ) ).mul( .4 );   // no sheen on leaves seen from behind
	// light through the needles: the sun is already shadowed, so this only glows where light really arrives
	m.thicknessColorNode = glow( t.rgb, translucency ).mul( data.b );
	m.thicknessDistortionNode = float( .35 ); m.thicknessAmbientNode = float( .10 ); m.thicknessAttenuationNode = float( .24 ); m.thicknessPowerNode = float( 3 ); m.thicknessScaleNode = float( 1.7 );
	return m;
}
export function barkMaterial( T, { moss = 0 } = {} ) {
	const m = new THREE.MeshStandardNodeMaterial( { metalness: 0 } ), o = texture( T.orm, uv() ), c = texture( T.color, uv() ).rgb;
	// moss gathers in blotches at the foot (COLOR_0.a) and on what faces up
	const blot = texture( T.color, uv().mul( .23 ) ).g.mul( 3.2 ).add( o.r.oneMinus().mul( .8 ) ), k = smoothstep( .75, 1.25, data.a.mul( moss ).add( blot ) ).mul( data.a.mul( 1.4 ).min( 1 ) );
	m.colorNode = moss ? mix( c, vec3( .085, .115, .022 ).mul( c.g.mul( 7 ).add( .35 ) ), k ) : c; m.normalNode = bentNormal( texture( T.normal, uv() ), 1 ); m.roughnessNode = o.g; m.aoNode = o.r.mul( data.b ); return m;
}
// impostor: a camera-facing card around the trunk axis, blending the two nearest of the 8 views
export function impostorMaterial( T, w, h, translucency, views = 8, alphaTest = .4 ) {
	const m = new THREE.MeshSSSNodeMaterial( { side: THREE.DoubleSide, roughness: .8 } ), TAU = Math.PI * 2;
	const base = instancedBufferAttribute( T.pos, 'vec4' ), sy = instancedBufferAttribute( T.yaw, 'vec2' );   // xyz + scale, yaw
	const to = cameraPosition.xz.sub( base.xz ).normalize(), right = vec2( to.y, to.x.negate() );
	const p = positionGeometry; m.positionNode = vec3( base.x.add( right.x.mul( p.x.mul( w ).mul( base.w ) ) ), base.y.add( p.y.mul( h ).mul( base.w ) ).add( float( T.y0 || 0 ).mul( base.w ) ), base.z.add( right.y.mul( p.x.mul( w ).mul( base.w ) ) ) );
	const a = varying( fract( atan( to.x, to.y ).sub( sy.x ).div( TAU ) ).mul( views ) ), k0 = floor( a ), f = fract( a );
	const cell = k => vec2( k.mod( views ).add( uv().x.clamp( .004, .996 ) ).div( views ), uv().y );
	// one sharp view per pixel, dithered between neighbours: keeps the outline crisp
	const ign = fract( fract( screenCoordinate.x.mul( .06711056 ).add( screenCoordinate.y.mul( .00583715 ) ) ).mul( 52.9829189 ) ), k = f.greaterThan( ign.mul( .24 ).add( .38 ) ).select( k0.add( 1 ), k0 ), t = texture( T.color, cell( k ) ), n = texture( T.normal, cell( k ) );
	m.colorNode = vec4( seenFromBehind( t.rgb ).mul( n.a.mul( .5 ).add( .5 ) ), t.a ); m.alphaTest = alphaTest;   // no self-shadowing on a card: occlusion stands in for it
	m.aoNode = n.a; m.specularIntensityNode = smoothstep( - .1, .6, positionViewDirection.dot( sunView ) ).mul( .4 );
	const R = varying( vec3( right.x, 0, right.y ) ), F = varying( vec3( to.x, 0, to.y ) ), nv = n.xyz.mul( 2 ).sub( 1 );
	const nw = R.mul( nv.x ).add( vec3( 0, 1, 0 ).mul( nv.y ) ).add( F.mul( nv.z ) ); m.normalNode = cameraViewMatrix.mul( vec4( nw, 0 ) ).xyz.normalize();
	m.thicknessColorNode = glow( t.rgb, translucency ).mul( n.a ); m.thicknessDistortionNode = float( .35 ); m.thicknessAmbientNode = float( .10 ); m.thicknessAttenuationNode = float( .24 ); m.thicknessPowerNode = float( 3 ); m.thicknessScaleNode = float( 1.7 );
	return m;
}
