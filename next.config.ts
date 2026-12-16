import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The painter's Window snap loads opencv.js with createRequire (src/scenes/snap),
  // which file tracing can't follow: ship it with the function that paints.
  outputFileTracingIncludes: {
    "/api/paint": ["./node_modules/@techstark/opencv-js/dist/opencv.js", "./node_modules/@techstark/opencv-js/package.json"],
  },
};

export default nextConfig;
