// Oficina Virtual Dos-Be: escena 3D (Three.js). Si no hay WebGL o la pantalla es chica, app.js usa la vista 2D.
window.Office3D = (() => {
  const OR = 0xf26a10, BLACK = 0x161616, WHITE = 0xf7f4ef;
  const STATE = {
    quieto: { label: 'Esperando', color: '#8a8a8a' },
    trabajando: { label: 'Trabajando…', color: '#2f7de1' },
    listo: { label: 'Informe listo', color: '#1b7a3d' },
    alerta: { label: 'Alerta', color: '#c62828' },
    aprobacion: { label: 'Esperando aprobación', color: '#f26a10' }
  };
  const canWebGL = () => { try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); } catch (_) { return false; } };

  async function mount(el, opts) {
    const THREE = await import('three');
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    el.innerHTML = ''; el.style.position = 'relative';
    const W = () => el.clientWidth, H = () => el.clientHeight;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(W(), H());
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.append(renderer.domElement); renderer.domElement.style.display = 'block'; renderer.domElement.style.borderRadius = '14px';
    renderer.domElement.setAttribute('aria-label', 'Oficina 3D: tocá un personaje para ver su informe');

    const scene = new THREE.Scene(); scene.background = new THREE.Color(0xf3e6d6);
    scene.fog = new THREE.Fog(0xf3e6d6, 26, 46);
    const cam = new THREE.PerspectiveCamera(40, W() / H(), 0.1, 100); cam.position.set(0, 11.5, 15.5);
    const ctl = new OrbitControls(cam, renderer.domElement);
    ctl.target.set(0, 1, -0.8); ctl.enablePan = false; ctl.minDistance = 10; ctl.maxDistance = 24;
    ctl.minPolarAngle = 0.5; ctl.maxPolarAngle = 1.25; ctl.minAzimuthAngle = -0.9; ctl.maxAzimuthAngle = 0.9; ctl.enableDamping = true; ctl.update();

    scene.add(new THREE.HemisphereLight(0xfff4e6, 0x6b4a2b, 1.1));
    const sun = new THREE.DirectionalLight(0xffe2c0, 2.1); sun.position.set(6, 14, 8); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 }); scene.add(sun);
    const warm = new THREE.PointLight(0xffa050, 18, 18); warm.position.set(0, 5, -6); scene.add(warm);

    const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, ...o });
    const box = (w, h, d, m, x, y, z, parent = scene) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; parent.add(b); return b; };

    // Piso de madera, paredes blancas con franja naranja
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 22), mat(0xc79a6b, { roughness: 0.85 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    for (let i = -13; i <= 13; i += 1.4) box(0.02, 0.005, 22, mat(0xb88a5c), i, 0.003, 0);
    box(28, 6, 0.3, mat(WHITE), 0, 3, -11); box(28, 0.5, 0.32, mat(OR), 0, 1.4, -10.98);
    box(0.3, 6, 22, mat(WHITE), -14, 3, 0); box(0.32, 0.5, 22, mat(OR), -13.98, 1.4, 0);
    box(0.3, 6, 22, mat(WHITE), 14, 3, 0); box(0.32, 0.5, 22, mat(OR), 13.98, 1.4, 0);
    // Cartel Dos-Be en la pared
    const sign = document.createElement('canvas'); sign.width = 1024; sign.height = 256; const g = sign.getContext('2d');
    g.fillStyle = '#161616'; g.fillRect(0, 0, 1024, 256); g.font = '800 150px Archivo, Arial, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center';
    g.fillStyle = '#fff'; g.fillText('Dos', 330, 135); g.fillStyle = '#f26a10'; g.fillText('-', 512, 135); g.fillStyle = '#fff'; g.fillText('Be', 690, 135);
    const signTex = new THREE.CanvasTexture(sign); signTex.colorSpace = THREE.SRGBColorSpace;
    const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), new THREE.MeshBasicMaterial({ map: signTex })); signMesh.position.set(-8.2, 4.1, -10.84); scene.add(signMesh);
    // Estanterías del depósito (contexto) a la izquierda
    for (let k = 0; k < 2; k++) { const sx = -12.4, sz = -6 + k * 5; box(1.2, 3.6, 3.4, mat(0x2b2b2b), sx, 1.8, sz);
      for (let j = 0; j < 4; j++) for (let q = 0; q < 3; q++) box(0.9, 0.55, 0.9, mat([OR, 0xd9b48a, WHITE][(j + q + k) % 3]), sx + 0.1, 0.55 + j * 0.85, sz - 1.05 + q * 1.05); }
    // Plantas
    const plant = (x, z) => { box(0.7, 0.8, 0.7, mat(BLACK), x, 0.4, z); const l = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12), mat(0x3f7d3a)); l.position.set(x, 1.4, z); l.castShadow = true; scene.add(l); };
    plant(12.6, -9.6); plant(-12.6, 8.5); plant(12.6, 8.5);

    const pickables = []; const actors = {};
    function person(key, x, z, shirt, rotY, hair) {
      const grp = new THREE.Group(); grp.position.set(x, 0, z); grp.rotation.y = rotY; scene.add(grp);
      const chair = new THREE.Group(); grp.add(chair);
      box(1, 0.15, 1, mat(BLACK), 0, 0.85, 0.55, chair); box(1, 1.1, 0.15, mat(BLACK), 0, 1.45, 1.02, chair); box(0.12, 0.8, 0.12, mat(0x444444), 0, 0.4, 0.55, chair);
      const body = new THREE.Group(); body.position.set(0, 0.95, 0.5); grp.add(body);
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.6, 6, 16), mat(shirt)); torso.position.y = 0.75; torso.castShadow = true; body.add(torso);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.33, 24, 18), mat(0xe9b98f, { roughness: 0.6 })); head.position.y = 1.55; head.castShadow = true; body.add(head);
      const hr = new THREE.Mesh(new THREE.SphereGeometry(0.35, 24, 18, 0, Math.PI * 2, 0, Math.PI / 2), mat(hair)); hr.position.y = 1.6; body.add(hr);
      const armM = mat(shirt); [-1, 1].forEach(s => { const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.55, 4, 8), armM); a.position.set(0.45 * s, 0.85, -0.25); a.rotation.x = 1.1; a.castShadow = true; body.add(a); body.userData['arm' + s] = a; });
      [torso, head, hr].forEach(m => { m.userData.key = key; pickables.push(m); });
      actors[key] = { grp, body, head, anchor: new THREE.Vector3(x, 3.35, z), state: 'quieto', phase: Math.random() * 6 };
      return grp;
    }
    function desk(x, z, rotY, screenColor) {
      const d = new THREE.Group(); d.position.set(x, 0, z); d.rotation.y = rotY; scene.add(d);
      box(2.6, 0.12, 1.3, mat(WHITE, { roughness: 0.4 }), 0, 1.3, -0.35, d);
      [[-1.2, -0.9], [1.2, -0.9], [-1.2, 0.2], [1.2, 0.2]].forEach(([a, b]) => box(0.1, 1.3, 0.1, mat(BLACK), a, 0.65, b, d));
      box(1.2, 0.75, 0.06, mat(BLACK), 0, 1.85, -0.75, d);
      const scr = box(1.1, 0.65, 0.02, new THREE.MeshStandardMaterial({ color: screenColor, emissive: screenColor, emissiveIntensity: 0.6 }), 0, 1.85, -0.71, d);
      box(0.9, 0.04, 0.3, mat(0x333333), 0, 1.38, -0.1, d);
      box(0.35, 0.45, 0.35, mat(OR), 0.95, 1.58, -0.5, d);
      return scr;
    }
    // Tres empleados en sus escritorios
    const desks = [['stock', -5.5, 2.2, OR, 0x3a2a1d, 0xffb27a], ['clientes', 0, 2.2, BLACK, 0x111111, 0x9fd0ff], ['comercial', 5.5, 2.2, 0xffffff, 0x6b3b1d, 0xffe08a]];
    desks.forEach(([k, x, z, sh, hair, scr]) => { desk(x, z, 0, scr); person(k, x, z, sh, 0, hair); });
    // Oficina de vidrio de la jefa, al fondo, mirando a los tres
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0, side: THREE.DoubleSide });
    box(8, 3.4, 0.08, glass, 0, 1.7, -3.6); box(0.08, 3.4, 4.6, glass, -4, 1.7, -5.9); box(0.08, 3.4, 4.6, glass, 4, 1.7, -5.9);
    [[-4, -3.6], [4, -3.6], [-1.6, -3.6], [1.6, -3.6]].forEach(([a, b]) => box(0.12, 3.4, 0.12, mat(BLACK), a, 1.7, b));
    // marco del techo (sin losa, para ver a la jefa desde arriba)
    box(8.1, 0.12, 0.12, mat(BLACK), 0, 3.42, -3.6); box(8.1, 0.12, 0.12, mat(BLACK), 0, 3.42, -8.2); box(0.12, 0.12, 4.7, mat(BLACK), -4, 3.42, -5.9); box(0.12, 0.12, 4.7, mat(BLACK), 4, 3.42, -5.9);
    box(8, 0.08, 0.1, mat(OR), 0, 3.3, -3.58); box(0.08, 3.4, 0.12, mat(BLACK), -4, 1.7, -8.2); box(0.08, 3.4, 0.12, mat(BLACK), 4, 1.7, -8.2);
    box(5, 0.02, 3.6, mat(0x2a2a2a, { roughness: 0.9 }), 0, 0.011, -6);
    desk(0, -6.6, Math.PI, 0xffd0a8);
    person('jefa', 0, -6.6, BLACK, Math.PI, 0x2a1a10);
    box(1.4, 0.9, 0.05, mat(OR, { emissive: OR, emissiveIntensity: 0.25 }), -2.6, 2.3, -10.8);
    actors.jefa.anchor.set(0, 3.6, -6.6);

    // Globitos de estado (HTML sobre el lienzo)
    const tags = {};
    const NAMES = { stock: 'Encargado de Depósito', clientes: 'Analista de Clientes', comercial: 'Ejecutivo Comercial', jefa: 'Candela · Jefa' };
    Object.keys(actors).forEach(k => {
      const t = document.createElement('button'); t.className = 'o3tag'; t.type = 'button'; t.dataset.k = k;
      t.innerHTML = `<b></b><span></span>`; t.querySelector('b').textContent = NAMES[k];
      t.onclick = () => opts.onPick(k); el.append(t); tags[k] = t;
    });
    const css = document.createElement('style'); css.textContent = `.o3tag{position:absolute;transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;gap:2px;background:#161616;color:#fff;border:0;border-radius:12px;padding:6px 10px;font:600 12px/1.2 Archivo,system-ui,sans-serif;cursor:pointer;white-space:nowrap;min-height:auto;box-shadow:0 4px 14px rgb(0 0 0/.25)}.o3tag::after{content:'';position:absolute;bottom:-6px;left:50%;margin-left:-6px;border:6px solid transparent;border-bottom:0;border-top-color:#161616}.o3tag span{display:flex;align-items:center;gap:5px;font-weight:700}.o3tag span::before{content:'';width:9px;height:9px;border-radius:50%;background:var(--c)}.o3tag.pulse span::before{animation:o3p 1s infinite}@keyframes o3p{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.o3tag.pulse span::before{animation:none}}`;
    el.append(css);

    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let downAt = null;
    renderer.domElement.addEventListener('pointerdown', e => downAt = [e.clientX, e.clientY]);
    renderer.domElement.addEventListener('pointerup', e => {
      if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;
      const r = renderer.domElement.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, cam); const hit = ray.intersectObjects(pickables)[0]; if (hit) opts.onPick(hit.object.userData.key);
    });
    renderer.domElement.addEventListener('pointermove', e => {
      const r = renderer.domElement.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, cam); renderer.domElement.style.cursor = ray.intersectObjects(pickables).length ? 'pointer' : 'grab';
    });

    const ro = new ResizeObserver(() => { renderer.setSize(W(), H()); cam.aspect = W() / H(); cam.updateProjectionMatrix(); }); ro.observe(el);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let alive = true, t0 = performance.now(); const v = new THREE.Vector3();
    function frame(now) {
      if (!alive) return; if (!el.isConnected) { destroy(); return; }
      const t = (now - t0) / 1000; ctl.update();
      Object.entries(actors).forEach(([k, a]) => {
        const busy = a.state === 'trabajando', s = reduce ? 0 : 1;
        a.body.position.y = 0.95 + s * Math.sin(t * (busy ? 9 : 1.6) + a.phase) * (busy ? 0.03 : 0.015);
        a.head.rotation.y = s * Math.sin(t * 0.7 + a.phase) * 0.25;
        [-1, 1].forEach(q => { const arm = a.body.userData['arm' + q]; if (arm) arm.rotation.x = 1.1 + (busy ? s * Math.sin(t * 14 + q) * 0.18 : 0); });
        v.copy(a.anchor).project(cam); const tag = tags[k];
        tag.style.left = ((v.x + 1) / 2 * W()) + 'px'; tag.style.top = ((1 - v.y) / 2 * H()) + 'px'; tag.style.display = v.z < 1 ? '' : 'none';
      });
      renderer.render(scene, cam); requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    function update(states) {
      Object.entries(states).forEach(([k, st]) => { const a = actors[k], tag = tags[k]; if (!a) return; a.state = st.estado;
        const info = STATE[st.estado] || STATE.quieto; tag.style.setProperty('--c', info.color);
        tag.querySelector('span').textContent = st.texto || info.label; tag.classList.toggle('pulse', st.estado === 'alerta' || st.estado === 'aprobacion' || st.estado === 'trabajando');
        tag.setAttribute('aria-label', NAMES[k] + ': ' + (st.texto || info.label)); });
    }
    function destroy() { alive = false; ro.disconnect(); renderer.dispose(); }
    return { update, destroy };
  }
  return { mount, canWebGL, STATE };
})();
