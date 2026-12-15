// The renderer. Four stages per frame:
//   1. ray-traced scene into a float target (planet, rings, Moon, stars) + depth for the planet,
//   2. orbit ribbon and satellite in world space against that depth,
//   3. bloom pyramid,
//   4. composite to the screen: tonemap, grain, vignette, lens ghosts, motion smear.

import { createContext, createProgram, createScreenTriangle, createTarget, loadTexture } from './gl.js';
import {
  SCREEN_VERT, SCENE_FRAG, BRIGHT_FRAG, BLUR_FRAG, COMPOSITE_FRAG, GEO_VERT, GEO_FRAG,
} from './shaders.js';

const TEXTURES = ['earth-day', 'earth-night', 'earth-data', 'mars', 'moon', 'saturn'];
const NEAR = 0.05;
const FAR = 300;

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = createContext(canvas);
    if (!gl) throw new Error('WebGL 2 is not available');
    this.gl = gl;
    this.hdr = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');

    this.scenePass = createProgram(gl, SCREEN_VERT, SCENE_FRAG);
    this.brightPass = createProgram(gl, SCREEN_VERT, BRIGHT_FRAG);
    this.blurPass = createProgram(gl, SCREEN_VERT, BLUR_FRAG);
    this.compositePass = createProgram(gl, SCREEN_VERT, COMPOSITE_FRAG);
    this.geoPass = createProgram(gl, GEO_VERT, GEO_FRAG);

    this.screenVao = createScreenTriangle(gl);
    this.textures = {};
    this.targets = null;
    this.width = 0;
    this.height = 0;
    this.pixelScale = 1;

    // interleaved orbit geometry: pos(3) dir(3) corner(2) s(1) kind(1)
    this.geoVao = gl.createVertexArray();
    gl.bindVertexArray(this.geoVao);
    this.geoBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.geoBuffer);
    const stride = 10 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 36);
    gl.bindVertexArray(null);

    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
    });
  }

  // Draw with small maps first, then replace them without blocking interaction.
  async load(base, onProgress) {
    const gl = this.gl;
    let done = 0;
    await Promise.all(TEXTURES.map(async (name) => {
      const texture = await loadTexture(gl, `${base}${name}.webp`, this.anisotropy);
      this.textures[name] = texture;
      done += 1;
      onProgress(done, TEXTURES.length);
    }));
  }

  async loadDetail(base, refresh) {
    const gl = this.gl;
    if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096 || navigator.connection?.saveData) return;
    for (const name of ['earth-day', 'earth-night', 'earth-data', 'mars']) {
      if (this.lost) return;
      try {
        const texture = await loadTexture(gl, `${base}${name}-hd.webp`, this.anisotropy);
        gl.deleteTexture(this.textures[name]);
        this.textures[name] = texture;
        refresh();
      } catch (error) {
        console.warn('Using standard map', name, error);
      }
    }
  }

  // Allocates targets for a framebuffer of the given size; `scale` converts CSS pixels to it.
  resize(width, height, scale) {
    const gl = this.gl;
    width = Math.max(2, Math.round(width * scale));
    height = Math.max(2, Math.round(height * scale));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.pixelScale = scale;
    this.canvas.width = width;
    this.canvas.height = height;
    if (this.targets) Object.values(this.targets).forEach((t) => t.dispose());
    const at = (div) => [Math.max(2, width >> div), Math.max(2, height >> div)];
    this.targets = {
      scene: createTarget(gl, width, height, { hdr: this.hdr, depth: true }),
      b0: createTarget(gl, ...at(2)),
      b0t: createTarget(gl, ...at(2)),
      b1: createTarget(gl, ...at(3)),
      b1t: createTarget(gl, ...at(3)),
      b2: createTarget(gl, ...at(4)),
      b2t: createTarget(gl, ...at(4)),
    };
  }

  // Uploads the orbit ribbon (2 * n vertices, triangle strip) followed by extra strips.
  setGeometry(data) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.geoBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    this.vertexCount = data.length / 10;
  }

  render(frame) {
    const gl = this.gl;
    if (this.lost || !this.targets) return;
    const { width, height, pixelScale } = this;
    const t = this.targets;
    const cam = frame.camera;

    // 1. scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.scene.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const sp = this.scenePass;
    gl.useProgram(sp.program);
    gl.bindVertexArray(this.screenVao);
    const units = { 'earth-day': ['tDay', 0], 'earth-night': ['tNight', 1], 'earth-data': ['tData', 2], mars: ['tMars', 3], moon: ['tMoon', 4], saturn: ['tSaturn', 5] };
    Object.entries(units).forEach(([name, [uniform, unit]]) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[name]);
      gl.uniform1i(sp.uniforms[uniform], unit);
    });
    gl.uniform2f(sp.uniforms.uRes, width, height);
    gl.uniform3fv(sp.uniforms.uCamPos, cam.pos);
    gl.uniform3fv(sp.uniforms.uCamRight, cam.right);
    gl.uniform3fv(sp.uniforms.uCamUp, cam.up);
    gl.uniform3fv(sp.uniforms.uCamFwd, cam.fwd);
    gl.uniform1f(sp.uniforms.uTanHalf, cam.tanHalf);
    gl.uniform2f(sp.uniforms.uNearFar, NEAR, FAR);
    gl.uniform3fv(sp.uniforms.uSun, frame.sun);
    gl.uniformMatrix3fv(sp.uniforms.uFrame, false, frame.planet.frame);
    gl.uniform3fv(sp.uniforms.uPos, frame.planet.pos);
    gl.uniform1f(sp.uniforms.uRad, frame.planet.radius);
    gl.uniform1i(sp.uniforms.uType, frame.planet.type);
    gl.uniform1f(sp.uniforms.uRing, frame.planet.ring);
    gl.uniform1f(sp.uniforms.uTime, frame.time);
    if (frame.moon) {
      gl.uniform4f(sp.uniforms.uMoon, ...frame.moon.pos, frame.moon.radius);
      gl.uniformMatrix3fv(sp.uniforms.uMoonFrame, false, frame.moon.frame);
    } else {
      gl.uniform4f(sp.uniforms.uMoon, 0, 0, 0, 0);
    }
    gl.uniform1f(sp.uniforms.uUniverse, frame.universe);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. orbit geometry against the depth written by the ray tracer
    const geo = frame.geometry;
    if (geo && this.vertexCount) {
      const gp = this.geoPass;
      gl.useProgram(gp.program);
      gl.bindVertexArray(this.geoVao);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniformMatrix4fv(gp.uniforms.uView, false, geo.view);
      gl.uniformMatrix4fv(gp.uniforms.uProj, false, geo.proj);
      gl.uniform2f(gp.uniforms.uRes, width, height);
      gl.uniform1f(gp.uniforms.uSatS, geo.satS);
      gl.uniform1f(gp.uniforms.uOrbit, geo.line);
      gl.uniform1f(gp.uniforms.uShow, geo.orbit);
      gl.uniform3f(gp.uniforms.uColor, 0.55, 0.82, 1.0);
      gl.uniform1f(gp.uniforms.uWidth, 1.5 * pixelScale);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, geo.ribbonCount);
      gl.uniform1f(gp.uniforms.uWidth, 6 * pixelScale);
      gl.drawArrays(gl.TRIANGLE_STRIP, geo.ribbonCount, 2);      // perigee tick
      gl.drawArrays(gl.TRIANGLE_STRIP, geo.ribbonCount + 2, 2);  // apogee tick
      gl.uniform1f(gp.uniforms.uSize, 13 * pixelScale);
      gl.drawArrays(gl.TRIANGLE_STRIP, geo.ribbonCount + 4, 4);  // satellite glow
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.screenVao);
    }

    // 3. bloom
    const draw = (pass, target, setup) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
      if (target) gl.viewport(0, 0, target.width, target.height);
      gl.useProgram(pass.program);
      setup(pass.uniforms);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bind = (unit, target) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
    };
    const thresh = this.hdr ? 1.05 : 0.72;
    draw(this.brightPass, t.b0, (u) => {
      bind(0, t.scene);
      gl.uniform1i(u.uSrc, 0);
      gl.uniform2f(u.uTexel, 2 / width, 2 / height);
      gl.uniform1f(u.uThresh, thresh);
    });
    const blurLevel = (level, temp, next, downsample) => {
      const sx = 1 / level.width, sy = 1 / level.height;
      draw(this.blurPass, temp, (u) => {
        bind(0, level);
        gl.uniform1i(u.uSrc, 0);
        gl.uniform2f(u.uOffset, 1.2 * sx, 0);
      });
      draw(this.blurPass, level, (u) => {
        bind(0, temp);
        gl.uniform1i(u.uSrc, 0);
        gl.uniform2f(u.uOffset, 0, 1.2 * sy);
      });
      if (next) {
        draw(this.brightPass, downsample, (u) => {
          bind(0, level);
          gl.uniform1i(u.uSrc, 0);
          gl.uniform2f(u.uTexel, 1.5 * sx, 1.5 * sy);
          gl.uniform1f(u.uThresh, 0);
        });
      }
    };
    blurLevel(t.b0, t.b0t, true, t.b1);
    blurLevel(t.b1, t.b1t, true, t.b2);
    blurLevel(t.b2, t.b2t, false, null);

    // 4. composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    const cp = this.compositePass;
    gl.useProgram(cp.program);
    [[0, t.scene], [1, t.b0], [2, t.b1], [3, t.b2]].forEach(([unit, target]) => bind(unit, target));
    gl.uniform1i(cp.uniforms.tScene, 0);
    gl.uniform1i(cp.uniforms.tB0, 1);
    gl.uniform1i(cp.uniforms.tB1, 2);
    gl.uniform1i(cp.uniforms.tB2, 3);
    gl.uniform2f(cp.uniforms.uRes, width, height);
    gl.uniform1f(cp.uniforms.uTime, frame.time);
    gl.uniform1f(cp.uniforms.uSmear, frame.smear * pixelScale);
    gl.uniform1f(cp.uniforms.uSunVis, frame.sunVisibility);
    gl.uniform2f(cp.uniforms.uSunScreen, frame.sunScreen[0] * pixelScale, height - frame.sunScreen[1] * pixelScale);
    gl.uniform1f(cp.uniforms.uBloom, this.hdr ? 0.27 : 0.2);
    gl.uniform1f(cp.uniforms.uExposure, 1.0);
    gl.uniform1f(cp.uniforms.uGrain, frame.grain);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
