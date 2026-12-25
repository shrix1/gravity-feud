// usage: node run.mjs '{"json":"scene"}' out.png  - headless Chrome on the throwaway preview page, never opens a window
import { chromium } from 'playwright-core'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import sharp from 'sharp';
const HERE = path.dirname( new URL( import.meta.url ).pathname ), ROOT = path.resolve( HERE, '../../../..' ), SCR = '/private/tmp/claude-501/s/528686449658/scratchpad/plants';
const MOUNT = { '/three/': ROOT + '/node_modules/three/', '/assets/': ROOT + '/public/assets/', '/scr/': SCR + '/', '/': HERE + '/' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg' };
export async function shoot( jobs, { w = 1400, h = 800, dsf = 2 } = {} ) {
	const srv = await new Promise( r => { const s = http.createServer( ( q, a ) => {
		const u = decodeURIComponent( q.url.split( '?' )[ 0 ] ), k = Object.keys( MOUNT ).find( m => u.startsWith( m ) ), f = path.join( MOUNT[ k ], u.slice( k.length ) );
		if ( ! f.startsWith( MOUNT[ k ].slice( 0, - 1 ) ) || ! fs.existsSync( f ) || fs.statSync( f ).isDirectory() ) { a.writeHead( 404 ); return a.end(); }
		a.writeHead( 200, { 'content-type': TYPES[ path.extname( f ) ] || 'application/octet-stream', 'cache-control': 'no-store' } ); fs.createReadStream( f ).pipe( a );
	} ).listen( 0, '127.0.0.1', () => r( s ) ); } );
	fs.mkdirSync( SCR + '/chrome', { recursive: true } ); const prof = fs.mkdtempSync( SCR + '/chrome/p-' );
	const ctx = await chromium.launchPersistentContext( prof, { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, viewport: { width: w, height: h }, deviceScaleFactor: dsf,
		args: [ '--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio' ] } );
	const res = [];
	try {
		const p = await ctx.newPage(); let n = 0;
		p.on( 'console', m => { if ( n ++ < 14 ) console.log( `[${ m.type() }]`, m.text().slice( 0, 500 ) ); } ); p.on( 'pageerror', e => console.log( '[pageerror]', String( e.stack || e ).slice( 0, 900 ) ) );
		await p.goto( `http://127.0.0.1:${ srv.address().port }/index.html` );
		await p.waitForFunction( 'window.ready', null, { timeout: 30000 } );
		for ( const [ json, out ] of jobs ) {
			if ( json.bake ) { const b = await p.evaluate( ( [ u, l ] ) => window.bakeImpostor( u, l ), [ json.bake, json.lod ?? 1 ] ); fs.writeFileSync( out, Buffer.from( b.data, 'base64' ) ); fs.writeFileSync( out + '.json', JSON.stringify( { w: b.w, h: b.h, ss: b.ss } ) ); console.log( 'baked', path.basename( out ), b.w.toFixed( 2 ), b.h.toFixed( 2 ) ); continue; }
			if ( json.check ) { const r = await p.evaluate( m => window.checkAll( m ), json.check ); for ( const o of r.out ) console.log( o.bad.length ? 'FAIL' : 'ok  ', o.id.padEnd( 11 ), String( o.tris ).padEnd( 16 ), o.mats.padEnd( 10 ), 'y', o.y.join( '..' ), o.bad.join( '; ' ) ); console.log( r.out[ 0 ].layout, JSON.stringify( r.tx, null, 1 ) ); continue; }
			const r = await p.evaluate( j => window.scene( j ), json );
			if ( out ) { const b = await p.screenshot( { type: 'png' } ); await sharp( b ).resize( w ).png().toFile( out ); }
			res.push( r ); if ( r && ! json.quiet ) console.log( path.basename( out || '' ), JSON.stringify( r ).slice( 0, 1500 ) );
		}
	} catch ( e ) { console.log( 'ERROR', String( e ).slice( 0, 700 ) ); process.exitCode = 1; }
	finally { await ctx.close().catch( () => {} ); srv.close(); fs.rmSync( prof, { recursive: true, force: true } ); }
	return res;
}
if ( process.argv[ 1 ] === new URL( import.meta.url ).pathname ) { const jobs = JSON.parse( fs.readFileSync( process.argv[ 2 ], 'utf8' ) ); await shoot( jobs.jobs, jobs.view ); process.exit(); }
