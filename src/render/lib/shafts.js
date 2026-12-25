// Half resolution sun shafts that read the real shadow cascades. GodraysNode only accepts Directional/PointLight with one
// shadow map and VolumeNodeMaterial skips lights without `distance`, so neither works with CSMShadowNode or SunLight.
// All uniforms update when the shafts quad is rendered, after the scene pass of the same camera, so it is safe in split screen.
import { Vector3, Matrix4 } from 'three/webgpu';
import { Fn, If, Loop, float, vec4, uv, uniform, reference, texture, rtt, int, exp, interleavedGradientNoise, screenCoordinate, projectionDepth, getViewPosition, dot, smoothstep } from 'three/tsl';
// adapters: list of { matrix(), end(), map() } from near to far
export const cascadesOfCSM = csm => csm.lights.map( ( l, i ) => ( { matrix: () => l.shadow.matrix, end: () => csm.breaks[ i ] * Math.min( csm.camera.far, csm.maxFar ), map: () => l.shadow.map.depthTexture } ) );
export const cascadesOfSun = sun => Array.from( { length: sun.shadow.getViewportCount() }, ( _, i ) => ( { matrix: () => sun.shadow.getMatrix( i ), end: () => sun.shadow._cascadeData[ i ].y, map: () => sun.shadow.map.depthTexture } ) );
export function cascadedShafts( { depth, camera, cascades, light, steps = 24, maxDistance = 200, resolutionScale = .5 } ) {
  const near = reference( 'near', 'float', camera ), far = reference( 'far', 'float', camera ), live = ( v, f ) => uniform( v ).onRenderUpdate( ( _, self ) => { f( self.value ); return self.value; } );
  const density = uniform( .012 ), anisotropy = uniform( .72 ), falloff = uniform( .012 ); let frame = 0;
  const jitter = uniform( 0 ).onRenderUpdate( () => ( frame = ( frame + 1 ) % 32 ) ), camPos = live( new Vector3(), v => v.setFromMatrixPosition( camera.matrixWorld ) ), camDir = live( new Vector3(), v => camera.getWorldDirection( v ) );
  const sunDir = live( new Vector3(), v => { v.setFromMatrixPosition( light.matrixWorld ); if ( light.target ) v.sub( light.target.position ); v.normalize(); } );
  const projInv = uniform( camera.projectionMatrixInverse ), world = uniform( camera.matrixWorld );
  const mats = cascades.map( c => live( new Matrix4(), m => m.copy( c.matrix() ) ) ), ends = cascades.map( c => uniform( 0 ).onRenderUpdate( () => c.end() ) );
  const march = Fn( () => {
    const maps = cascades.map( c => texture( c.map() ) ); // resolved when the quad is built, the shadow maps exist by then
    const d = projectionDepth( depth.sample( uv() ).r, near, far ), p = world.mul( vec4( getViewPosition( uv(), d, projInv ), 1 ) ).xyz;
    const ray = p.sub( camPos ).toVar(), len = ray.length().toVar(); ray.divAssign( len ); len.assign( len.min( maxDistance ) );
    const toView = dot( ray, camDir ).toVar(), noise = interleavedGradientNoise( screenCoordinate.xy.add( jitter.mul( 5.588 ) ) ).toVar();
    const sum = float( 0 ).toVar(), full = float( 0 ).toVar(), trans = float( 1 ).toVar(), prev = float( 0 ).toVar();
    Loop( { start: int( 0 ), end: int( steps ), type: 'int', condition: '<' }, ( { i } ) => {
      const s = float( i ).add( noise ).div( steps ), t = s.mul( s ).mul( len ).toVar(), pos = camPos.add( ray.mul( t ) ).toVar(), z = t.mul( toView ).toVar(), lit = float( 1 ).toVar();
      for ( let c = cascades.length - 1; c >= 0; c -- ) If( z.lessThan( ends[ c ] ), () => { const q = mats[ c ].mul( vec4( pos, 1 ) ).xyz.toVar(); lit.assign( maps[ c ].sample( q.xy.mul( T_FLIP ).add( T_OFF ) ).compare( q.z.sub( .0008 ) ).r ); } );
      const dt = t.sub( prev ).max( 0 ).toVar(); prev.assign( t ); const a = density.mul( exp( pos.y.sub( camPos.y ).mul( falloff ).negate().min( 2 ) ) ).mul( dt ).toVar();
      sum.addAssign( lit.mul( trans ).mul( a ) ); full.addAssign( trans.mul( a ) ); trans.mulAssign( exp( a.negate() ) );
    } );
    const g = anisotropy, phase = g.mul( g ).oneMinus().div( g.mul( g ).add( 1 ).sub( g.mul( 2 ).mul( dot( ray, sunDir ) ) ).pow( 1.5 ) ).mul( .0796 );
    // Beams are only worth showing where something breaks the light. Air that is lit all the way is just haze, which the
    // materials already have; adding it here as well would bleach the sky.
    const share = sum.div( full.max( 1e-5 ) ), beams = float( 1 ).sub( smoothstep( .7, .97, share ).mul( .9 ) );
    return vec4( sum.mul( phase ).mul( beams ), trans, 0, 1 ); // r: in-scattered sun, g: transmittance
  } );
  const node = rtt( march(), null, null, { resolutionScale, depthBuffer: false } ); node.name = 'sunShafts';
  return { node, density, anisotropy, falloff };
}
import { vec2 } from 'three/tsl'; const T_FLIP = vec2( 1, - 1 ), T_OFF = vec2( 0, 1 );
