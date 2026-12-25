/**
 * Where the three shadow maps end: mostly by proportion, so that the first one is fine enough for tyres and handlebars and the
 * last one still reaches the woods. Three places have to agree on this: the light, the plants and the ground.
 */
export function split(near, far, i, n = 3) {
	const q = i / n;
	if (i >= n) return far;
	return (near + (far - near) * q) * 0.2 + near * Math.pow(far / near, q) * 0.8;
}
