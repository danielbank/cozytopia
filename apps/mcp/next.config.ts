import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // open_room reads the site's bundled Rooms from disk (src/publicRooms.ts):
  // ship them with the function, at the same path beside this app.
  outputFileTracingIncludes: {
    "/api/mcp": ["../web/public/rooms/**/*"],
  },
};

export default nextConfig;
