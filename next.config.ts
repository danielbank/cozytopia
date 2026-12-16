import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The painter's Window snap loads opencv.js with createRequire (src/scenes/snap),
  // which file tracing can't follow: ship it with the function that paints.
  outputFileTracingIncludes: {
    "/api/paint": ["./node_modules/@techstark/opencv-js/dist/opencv.js", "./node_modules/@techstark/opencv-js/package.json"],
    // PROTOTYPE (mcp-app): open_room reads the designer rooms' manifests.
    "/api/mcp": ["./public/rooms/**/*"],
  },
  // PROTOTYPE (mcp-app): the Embedded Room runs on the MCP host's sandbox origin and
  // fetches Stills, samples and ambience from here, and draws Stills into a canvas.
  async headers() {
    const cors = [{ key: "Access-Control-Allow-Origin", value: "*" }];
    return ["/rooms/:path*", "/instruments/:path*", "/ambience/:path*"].map((source) => ({ source, headers: cors }));
  },
};

export default nextConfig;
