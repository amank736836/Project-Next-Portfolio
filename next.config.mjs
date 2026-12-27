const isDev = process.env.NODE_ENV !== 'production';

function getSupabaseOrigin() {
	const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
	if (!rawUrl) return 'https://*.supabase.co';
	try {
		return new URL(rawUrl).origin;
	} catch {
		return 'https://*.supabase.co';
	}
}

const scriptSrc = [
	"'self'",
	"'unsafe-inline'",
	...(isDev ? ["'unsafe-eval'"] : []),
	'https://fonts.googleapis.com',
	'https://va.vercel-scripts.com',
	'https://vercel.live',
].join(' ');

const connectSrc = [
	"'self'",
	'https://res.cloudinary.com',
	'https://api.scalekit.com',
	'https://va.vercel-scripts.com',
	getSupabaseOrigin(),
	'https://www.vercel-status.com',
	'https://www.githubstatus.com',
	'https://vercel.live',
	'wss://ws-us3.pusher.com',
].join(' ');

/** @type {import('next').NextConfig} */
const nextConfig = {
	poweredByHeader: false,
	reactStrictMode: true,

	env: {
		APP_VERSION: process.env.npm_package_version || 'dev',
	},

	// Control stale-while-revalidate window for ISR cache-control headers.
	expireTime: 60 * 60,

	images: {
		remotePatterns: [
			{
				protocol: 'https',
				hostname: 'res.cloudinary.com',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'images.unsplash.com',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'via.placeholder.com',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 's.wordpress.com',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'image.thum.io',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'api.microlink.io',
				pathname: '/**',
			},
		],
		formats: ['image/avif', 'image/webp'],
		minimumCacheTTL: 60 * 60 * 24,
		qualities: [75, 80, 85],
		// Sandboxed SVG handling required for codolio.svg rendered via next/image
		dangerouslyAllowSVG: true,
		contentDispositionType: 'attachment',
		contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
	},

	async headers() {
		return [
			{
				source: '/:path*',
				headers: [
					{
						key: 'Reporting-Endpoints',
						value: 'csp-endpoint="/api/csp-report"',
					},
					{
						key: 'X-Content-Type-Options',
						value: 'nosniff',
					},
					{
						key: 'X-Frame-Options',
						value: 'SAMEORIGIN',
					},
					{
						key: 'Referrer-Policy',
						value: 'strict-origin-when-cross-origin',
					},
					{
						key: 'Permissions-Policy',
						value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
					},
					{
						key: 'Content-Security-Policy',
						value: [
							"default-src 'self'",
							`script-src ${scriptSrc}`,
							"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
							"font-src 'self' https://fonts.gstatic.com https://vercel.live data:",
							"img-src 'self' data: https: blob:",
							`connect-src ${connectSrc}`,
							// frame-src allows any https origin: project live previews are
							// admin-managed and deployed on arbitrary hosts (Vercel, Render, ...).
							"frame-src 'self' https: blob:",
							"frame-ancestors 'self'",
							"base-uri 'self'",
							"form-action 'self' https://formspree.io",
							'report-uri /api/csp-report',
							'report-to csp-endpoint',
						].join('; '),
					},
				],
			},
			// Note: Avoid setting Cache-Control for '/_next/static' to preserve Next dev behavior
			{
				source: '/assets/:path*',
				headers: [
					{
						key: 'Cache-Control',
						value: 'public, max-age=31536000, immutable',
					},
				],
			},
			{
				source: '/api/auth/:path*',
				headers: [
					{
						key: 'Cache-Control',
						value: 'private, no-store, max-age=0, must-revalidate',
					},
				],
			},
		];
	},

	turbopack: {
		resolveAlias: {
			'@/*': './*',
		},
	},
};

export default nextConfig;
