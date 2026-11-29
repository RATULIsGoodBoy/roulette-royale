export const CrtPostShader = {
  name: 'CrtPostShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uTrauma: { value: 0 },
    uCrtEnabled: { value: 1.0 },
    uVignette: { value: 0.42 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uTrauma;
    uniform float uCrtEnabled;
    uniform float uVignette;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
    }

    vec2 barrelDistort(vec2 uv, float amt) {
      vec2 cc = uv - 0.5;
      float dist = dot(cc, cc);
      return uv + cc * dist * amt;
    }

    void main() {
      vec2 uv = vUv;
      if (uCrtEnabled > 0.5) {
        uv = barrelDistort(uv, 0.032 + uTrauma * 0.07);
      }

      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        gl_FragColor = vec4(0.01, 0.01, 0.015, 1.0);
        return;
      }

      // Horizontal glitch tear during recoil/damage trauma
      if (uTrauma > 0.05) {
        float tear = step(0.86 - uTrauma * 0.25, rand(vec2(floor(uv.y * 42.0), floor(uTime * 24.0))));
        uv.x += tear * (rand(vec2(uTime, uv.y)) - 0.5) * 0.045 * uTrauma;
      }

      // RGB chromatic aberration scales with trauma
      float chroma = (uCrtEnabled > 0.5 ? 0.0008 : 0.0002) + uTrauma * 0.011;
      vec2 dir = uv - 0.5;
      float r = texture2D(tDiffuse, uv + dir * chroma * 1.35).r;
      float g = texture2D(tDiffuse, uv).g;
      float b = texture2D(tDiffuse, uv - dir * chroma * 1.35).b;
      vec3 col = vec3(r, g, b);

      // Subtle CRT scanlines + fine film grain
      if (uCrtEnabled > 0.5) {
        float scan = sin(uv.y * 920.0 + uTime * 2.0) * 0.012;
        col -= scan;
        float grain = (rand(uv + fract(uTime)) - 0.5) * (0.012 + uTrauma * 0.055);
        col += grain;
      }

      // Vignette + crimson pulse on trauma
      float dist = length(vUv - 0.5);
      float vig = smoothstep(0.98, 0.32, dist * (1.0 + uVignette));
      col *= mix(1.0, vig, 0.45);

      if (uTrauma > 0.01) {
        float redEdge = smoothstep(0.32, 0.88, dist) * uTrauma;
        col += vec3(0.68, 0.03, 0.06) * redEdge * 0.75;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
