'use strict';
const $ = (selector) => document.querySelector(selector);
const canvas = $('#space');
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let paused = prefersReducedMotion;
let world = 0;
let showOrbit = true;
let altitude = 400;
let clock = 0;
let pointer = [0, 0];
let webglStatus = 'pending';

function updateOrbit() {
  altitude = Number($('#alt').value);
  const orbitRadius = 6371 + altitude;
  const speed = Math.sqrt(398600.4418 / orbitRadius);
  const period = 2 * Math.PI * Math.sqrt(orbitRadius ** 3 / 398600.4418) / 60;
  $('#altout').textContent = altitude.toLocaleString('ru-RU') + ' км';
  $('#speed').textContent = speed.toFixed(2) + ' км/с';
  $('#period').textContent = period.toFixed(1) + ' мин';
}
$('#alt').addEventListener('input', updateOrbit);
$('#reset').addEventListener('click', () => {
  $('#alt').value = 400;
  updateOrbit();
});
updateOrbit();

function updatePauseLabel() {
  $('#pause').textContent = paused ? '▶' : 'Ⅱ';
  $('#pause').setAttribute('aria-pressed', String(paused));
  $('#pause').setAttribute('aria-label', paused ? 'Возобновить анимацию' : 'Остановить анимацию');
}
$('#pause').addEventListener('click', () => {
  paused = !paused;
  updatePauseLabel();
});
updatePauseLabel();
$('#grid').addEventListener('click', () => {
  showOrbit = !showOrbit;
  $('#grid').textContent = 'Орбита: ' + (showOrbit ? 'вкл.' : 'выкл.');
  $('#grid').setAttribute('aria-pressed', String(showOrbit));
});
document.querySelectorAll('[data-world]').forEach((button) => {
  button.addEventListener('click', () => {
    world = Number(button.dataset.world);
    document.querySelectorAll('[data-world]').forEach((item) => {
      item.setAttribute('aria-pressed', String(item === button));
    });
  });
});

if ('IntersectionObserver' in window && !prefersReducedMotion) {
  const reveals = [...document.querySelectorAll('.reveal')];
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1 });
  document.body.classList.add('js');
  reveals.forEach((node) => observer.observe(node));
}
window.addEventListener('pointermove', (event) => {
  pointer = [event.clientX / window.innerWidth - 0.5, event.clientY / window.innerHeight - 0.5];
}, { passive: true });

function updateSceneVisibility() {
  const section = document.querySelector('#mission');
  const bounds = section.getBoundingClientRect();
  const visible = bounds.top < window.innerHeight * 0.75 && bounds.bottom > window.innerHeight * 0.2;
  document.body.classList.toggle('scene-active', visible);
}
window.addEventListener('scroll', updateSceneVisibility, { passive: true });
window.addEventListener('resize', updateSceneVisibility, { passive: true });
updateSceneVisibility();

function showFallback(error) {
  webglStatus = 'fallback';
  document.body.classList.add('no-gl');
  if (error) console.warn('ORBITAL: WebGL fallback in use.', error);
}
const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' });
if (!gl) {
  showFallback();
} else {
  try {
    startWebGL(gl);
    webglStatus = 'ready';
  } catch (error) {
    showFallback(error);
  }
}

function startWebGL(gl) {
  const vertexSource = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const fragmentSource = `precision highp float;
uniform vec2 res, center;
uniform float t, w, alt, orbit;
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(
    mix(mix(hash(i),hash(i+vec3(1.,0.,0.)),f.x),mix(hash(i+vec3(0.,1.,0.)),hash(i+vec3(1.,1.,0.)),f.x),f.y),
    mix(mix(hash(i+vec3(0.,0.,1.)),hash(i+vec3(1.,0.,1.)),f.x),mix(hash(i+vec3(0.,1.,1.)),hash(i+vec3(1.,1.,1.)),f.x),f.y),
    f.z
  );
}
float fb(vec3 p) {
  float v=0., a=.5;
  for(int i=0;i<5;i++){v+=a*noise(p);p=p*2.03+13.;a*=.5;}
  return v;
}
void main() {
  vec2 uv=gl_FragCoord.xy/res;
  vec2 q=(gl_FragCoord.xy-center*res)/res.y;
  vec2 p=q/.32;
  float d=length(p);
  vec3 col=vec3(.012,.019,.035)+vec3(.025,.045,.07)*exp(-d*d*.3);
  vec2 st=uv*vec2(res.x/res.y,1.)*280.;
  float star=hash(vec3(floor(st),4.));
  col+=vec3(.65,.8,1.)*step(.995,star)*exp(-18.*length(fract(st)-.5));
  col+=vec3(.025,.035,.065)*fb(vec3(uv*5.,3.));
  vec2 ring=mat2(.94,-.34,.34,.94)*p;
  float rr=length(vec2(ring.x,ring.y*3.1));
  float ringAlpha=step(1.25,rr)*step(rr,1.95)*(.25+.35*sin(rr*95.)*sin(rr*95.));
  if(w>1.5) col=mix(col,vec3(.69,.54,.35),ringAlpha*.8);
  float rOrbit=1.+alt/6371.;
  float od=abs(length(vec2(ring.x,ring.y*1.65))-rOrbit);
  if(orbit>.5&&w<.5) col+=vec3(.2,.6,.8)*exp(-od*160.)*.65;
  if(d<1.) {
    vec3 n=vec3(p,sqrt(max(0.,1.-d*d)));
    float a=t*.075;
    vec3 s=vec3(n.x*cos(a)+n.z*sin(a),n.y,-n.x*sin(a)+n.z*cos(a));
    float terrain=fb(s*4.5),detail=fb(s*32.);
    vec3 base=mix(vec3(.015,.09,.19),vec3(.19,.35,.19),smoothstep(.45,.55,terrain));
    base=mix(base,vec3(.54,.46,.30),smoothstep(.56,.68,terrain));
    float cloud=smoothstep(.55,.75,fb(s*8.+vec3(t*.012,0.,0.)));
    base=mix(base,vec3(.83,.88,.92),max(cloud*.8,smoothstep(.78,.97,abs(s.y))));
    if(w>.5) base=mix(vec3(.19,.055,.025),vec3(.79,.39,.19),terrain+detail*.25);
    if(w>1.5) base=mix(vec3(.39,.27,.15),vec3(.87,.72,.47),.5+.5*sin(s.y*65.+terrain*4.));
    float light=max(0.,dot(n,normalize(vec3(-.7,.55,.65))));
    float rim=pow(1.-n.z,3.);
    col=base*(.09+light*1.3)+vec3(.12,.43,.75)*rim*(w<.5?.7:.15);
  }
  if(w>1.5&&ring.y<0.) col=mix(col,vec3(.72,.58,.38),ringAlpha*.85);
  if(d>1.&&d<1.13) col+=vec3(.12,.42,.8)*exp(-(d-1.)*45.)*(w<.5?.6:.12);
  vec2 sat=vec2(cos(t*.55)*rOrbit,sin(t*.55)*rOrbit/1.65);
  sat=mat2(.94,.34,-.34,.94)*sat;
  if(orbit>.5&&w<.5) col+=vec3(.65,.9,1.)*exp(-length(p-sat)*95.);
  col*=1.-.25*length(uv-.5);
  gl_FragColor=vec4(col,1.);
}`;
  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error);
    }
    return shader;
  }
  const program = gl.createProgram();
  const vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const uniforms = {};
  ['res','center','t','w','alt','orbit'].forEach((name) => {
    uniforms[name] = gl.getUniformLocation(program, name);
  });
  let lastTime = 0, cx = .74, cy = .52;
  function render(now) {
    const delta = Math.min(.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    if (document.hidden) {
      requestAnimationFrame(render);
      return;
    }
    if (!paused) clock += delta;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.25, 1100 / window.innerHeight);
    const width = Math.max(1, Math.round(window.innerWidth * pixelRatio));
    const height = Math.max(1, Math.round(window.innerHeight * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    const mobile = window.innerWidth < 700;
    const labBounds = $('#lab').getBoundingClientRect();
    const inLab = Math.abs(labBounds.top) < window.innerHeight * .55;
    const targetX = (mobile ? .5 : .74) + (paused ? 0 : pointer[0] * .025);
    const targetY = (mobile ? .72 : .52) + (paused ? 0 : -pointer[1] * .025);
    cx += (targetX - cx) * .08;
    cy += (targetY - cy) * .08;
    gl.uniform2f(uniforms.res, width, height);
    gl.uniform2f(uniforms.center, cx, cy);
    gl.uniform1f(uniforms.t, clock);
    gl.uniform1f(uniforms.w, inLab ? 0 : world);
    gl.uniform1f(uniforms.alt, altitude);
    gl.uniform1f(uniforms.orbit, showOrbit ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(render);
  }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    showFallback(new Error('WebGL context lost'));
  }, { once: true });
  requestAnimationFrame(render);
}
