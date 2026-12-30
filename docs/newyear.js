// The New Year strip on both pages. Loaded right after its markup and not at the
// end of the page, so nothing below it jumps. Seasonal: remove with the film.
(function(){
  var strip = document.getElementById("ny-strip"), now = new Date(), gone = false, frame = 0;
  try { gone = localStorage.getItem("ny2027") === "hidden"; } catch (e) {}
  // 1 to 10 January 2027 in the visitor's own time, until they hide it.
  strip.hidden = gone || now < new Date(2027, 0, 1) || now >= new Date(2027, 0, 11);
  // The film links further down stay until the end of 14 February.
  document.documentElement.classList.toggle("ny-over", now >= new Date(2027, 1, 15));
  strip.querySelector("button").addEventListener("click", function(){
    strip.hidden = true;
    try { localStorage.setItem("ny2027", "hidden"); } catch (e) {}
  });

  var canvas = strip.querySelector("canvas"), ctx = canvas.getContext("2d"), text = strip.querySelector("span");
  var COLOURS = ["#ff5fae", "#4fe9ff", "#ffc861", "#5dffa4", "#b98cff"];
  var LIFE = 1900, bursts = [], next = 0, w = 0, h = 0, clear = [0, 0];

  function size(){
    var dpr = Math.min(window.devicePixelRatio || 1, 2), box = strip.getBoundingClientRect(), t = text.getBoundingClientRect();
    w = box.width; h = box.height; clear = [t.left - box.left, t.right - box.left];
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function burst(born){
    var x = Math.random() * w;
    // Fainter behind the words, so they stay easy to read.
    bursts.push({ x: x, y: h * (.2 + Math.random() * .5), r: 22 + Math.random() * 26, turn: Math.random() * 6.3, born: born,
      colour: COLOURS[Math.floor(Math.random() * COLOURS.length)], light: x > clear[0] - 24 && x < clear[1] + 24 ? .42 : 1 });
  }
  function draw(t){
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = "round"; ctx.lineWidth = 2;
    bursts.forEach(function(b){
      var age = (t - b.born) / LIFE;
      if (age < 0 || age >= 1) return;
      var out = 1 - Math.pow(1 - age, 3), tail = 1 - Math.pow(1 - Math.max(0, age - .2), 3);
      ctx.strokeStyle = b.colour;
      ctx.globalAlpha = b.light * Math.min(1, age * 12) * Math.pow(1 - age, .8);
      ctx.beginPath();
      for (var i = 0; i < 20; i++){
        var a = b.turn + i * Math.PI / 10, r = b.r * (i % 2 ? 1 : .68), fall = 9 * age * age;
        ctx.moveTo(b.x + Math.cos(a) * r * tail, b.y + Math.sin(a) * r * tail + fall);
        ctx.lineTo(b.x + Math.cos(a) * r * out, b.y + Math.sin(a) * r * out + fall);
      }
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }
  function run(t){
    if (strip.hidden) return stop();
    if (t >= next){
      bursts = bursts.filter(function(b){ return t - b.born < LIFE; });
      burst(t);
      next = t + (w > 700 ? 130 : 320) * (.6 + Math.random() * .8);
    }
    draw(t);
    frame = requestAnimationFrame(run);
  }
  function stop(){ cancelAnimationFrame(frame); frame = 0; }

  if (strip.hidden) return;
  size();
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Less motion asked for: one quiet picture of the same sky.
  function picture(){ bursts = []; for (var i = 0; i < w / 70; i++) burst(-LIFE * .35); draw(0); }
  window.addEventListener("resize", function(){ if (strip.hidden) return; size(); if (still) picture(); });
  if (still || !("IntersectionObserver" in window)) return picture();
  // Nothing is drawn while the strip is scrolled out of sight.
  new IntersectionObserver(function(e){ stop(); if (e[e.length - 1].isIntersecting){ size(); frame = requestAnimationFrame(run); } }).observe(strip);
})();
