import { location } from "@sandblaster/core";

export const SHADER_IO = {
  location0_vec3f: location(0, "vec3f"),
  location1_vec3f: location(1, "vec3f"),
  location2_vec2f: location(2, "vec2f"),
  location0_vec4f: location(0, "vec4f"),
  flat3_u32: location(3, "u32", { interpolate: "flat" }),
};
