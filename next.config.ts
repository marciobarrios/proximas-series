import { createRequire } from "node:module";
import type { NextConfig } from "next";

// An adapter in this file outranks the environment, including the empty adapter
// `upwind build` sets when VERCEL is present. Name it only off Vercel.
const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== "";

const nextConfig: NextConfig = {
  ...(onVercel
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve("@stayingupwind/adapter") }),
  reactCompiler: true,
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "image.tmdb.org",
        pathname: "/t/p/**",
      },
    ],
  },
};

export default nextConfig;
