import { useState } from "react";
import { ArrowDown, ArrowUpRight, Check, ChevronRight, X } from "lucide-react";

export function HomepageApproval() {
  const [loginOpen, setLoginOpen] = useState(false);
  const [saved, setSaved] = useState(false);

  const startDesign = () => {
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2400);
    document.getElementById("how-it-works")?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <main className="nn-shell">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Instrument+Serif:ital@0;1&display=swap');
        .nn-shell {
          --ink: #27231e; --muted: #7d766c; --paper: #e8e2d8; --cream: #f4efe7;
          --clay: #a65e43; --line: rgba(39,35,30,.16);
          min-height: 100dvh; background: var(--paper); color: var(--ink);
          font-family: 'DM Sans', sans-serif; overflow-x: hidden;
        }
        .nn-hero { position:relative; min-height: 732px; height: 94dvh; max-height: 900px; color:#f9f4ec; overflow:hidden; isolation:isolate; }
        .nn-hero img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center; z-index:-2; animation: nn-arrive 1.2s cubic-bezier(.2,.7,.2,1) both; }
        .nn-hero:after { content:""; position:absolute; inset:0; z-index:-1; background:linear-gradient(180deg,rgba(19,15,11,.57) 0%,rgba(19,15,11,.06) 30%,rgba(19,15,11,.14) 51%,rgba(19,15,11,.82) 100%); }
        .nn-topbar { display:flex; align-items:center; justify-content:space-between; padding:24px 21px; position:relative; z-index:1; animation: nn-rise .8s .1s both; }
        .nn-mark { color:inherit; text-decoration:none; font-size:14px; font-weight:600; letter-spacing:.04em; line-height:1.03; }
        .nn-mark span { display:block; font-size:9px; font-weight:500; letter-spacing:.18em; margin-top:5px; opacity:.72; }
        .nn-login { border:0; background:none; color:inherit; font:inherit; font-size:11px; letter-spacing:.16em; padding:8px 0; cursor:pointer; }
        .nn-login:after { content:""; display:block; height:1px; background:currentColor; transform:scaleX(0); transform-origin:right; transition:transform .25s ease; }
        .nn-login:hover:after,.nn-login:focus-visible:after { transform:scaleX(1); transform-origin:left; }
        .nn-hero-copy { position:absolute; left:21px; right:21px; bottom:45px; animation:nn-rise .9s .22s both; }
        .nn-kicker { font-size:10px; letter-spacing:.2em; text-transform:uppercase; color:#e4c8ae; margin:0 0 16px; }
        .nn-title { font-family:'Instrument Serif', serif; font-size:clamp(58px,17vw,88px); font-weight:400; letter-spacing:-.045em; line-height:.88; margin:0 0 23px; max-width:370px; }
        .nn-title em { display:block; color:#e7c8a6; }
        .nn-subtitle { font-size:14px; line-height:1.52; color:rgba(249,244,236,.82); max-width:285px; margin:0 0 27px; }
        .nn-primary { display:inline-flex; align-items:center; justify-content:center; gap:15px; min-height:50px; padding:0 18px 0 21px; border:1px solid #d3a17f; background:#b66c4d; color:#fff8ef; font:600 10px 'DM Sans',sans-serif; letter-spacing:.18em; cursor:pointer; transition:background .25s, transform .25s; }
        .nn-primary svg { transition:transform .25s; }
        .nn-primary:hover,.nn-primary:focus-visible { background:#c27a58; transform:translateY(-2px); }
        .nn-primary:hover svg { transform:translateX(3px); }
        .nn-scroll { position:absolute; right:21px; bottom:51px; display:flex; flex-direction:column; align-items:center; gap:10px; color:rgba(249,244,236,.65); font-size:9px; letter-spacing:.17em; writing-mode:vertical-rl; }
        .nn-scroll svg { animation: nn-bob 1.8s ease-in-out infinite; }
        .nn-intro { padding:78px 21px 84px; background:var(--cream); }
        .nn-intro-label { font-size:10px; letter-spacing:.18em; color:var(--clay); text-transform:uppercase; margin:0 0 25px; }
        .nn-intro h2 { font:400 44px/.98 'Instrument Serif',serif; letter-spacing:-.035em; max-width:340px; margin:0 0 22px; }
        .nn-intro h2 em { color:var(--clay); }
        .nn-intro p { color:#625b52; font-size:15px; line-height:1.65; max-width:325px; margin:0; }
        .nn-rule { height:1px; background:var(--line); margin:53px 0 0; }
        .nn-feature { display:flex; gap:18px; padding:20px 0 19px; border-bottom:1px solid var(--line); }
        .nn-feature-num { color:var(--clay); font:italic 17px 'Instrument Serif',serif; width:28px; }
        .nn-feature h3 { font-size:13px; font-weight:600; margin:0 0 6px; }
        .nn-feature p { color:var(--muted); font-size:12px; line-height:1.5; margin:0; max-width:265px; }
        .nn-quote { background:#29352f; color:#f2eade; padding:76px 21px 85px; position:relative; }
        .nn-quote:before { content:"“"; color:#bf7858; font:100px/.5 'Instrument Serif',serif; position:absolute; top:53px; left:20px; opacity:.7; }
        .nn-quote blockquote { font:400 34px/1.05 'Instrument Serif',serif; letter-spacing:-.03em; margin:45px 0 25px; max-width:335px; }
        .nn-quote cite { font-style:normal; font-size:10px; letter-spacing:.15em; text-transform:uppercase; color:#bfc3b5; }
        .nn-end { padding:77px 21px 95px; background:var(--paper); }
        .nn-end h2 { font:400 49px/.93 'Instrument Serif',serif; margin:0 0 22px; letter-spacing:-.04em; }
        .nn-end h2 em { color:var(--clay); }
        .nn-end p { font-size:14px; color:var(--muted); line-height:1.55; max-width:290px; margin:0 0 29px; }
        .nn-text-link { color:var(--ink); font-size:11px; letter-spacing:.13em; text-decoration:none; display:inline-flex; align-items:center; gap:9px; border-bottom:1px solid var(--ink); padding-bottom:7px; }
        .nn-text-link svg { transition:transform .2s; }.nn-text-link:hover svg { transform:translateX(3px); }
        .nn-toast { position:fixed; left:16px; right:16px; bottom:17px; background:#f5eee2; color:var(--ink); border:1px solid #c9a487; box-shadow:0 10px 30px rgba(24,18,11,.22); padding:15px 17px; display:flex; align-items:center; gap:10px; z-index:10; font-size:12px; animation:nn-rise .35s both; }
        .nn-toast svg { color:#72816d; }.nn-toast button { margin-left:auto; border:0; background:none; cursor:pointer; color:var(--muted); }
        .nn-modal-backdrop { position:fixed; inset:0; z-index:20; background:rgba(25,20,15,.58); display:flex; align-items:flex-end; animation:nn-fade .2s both; }
        .nn-modal { background:var(--cream); width:100%; padding:28px 22px 34px; animation:nn-rise .3s both; }
        .nn-modal-head { display:flex; justify-content:space-between; align-items:start; }.nn-modal h2 { font:400 38px/1 'Instrument Serif',serif; margin:0 0 8px; }.nn-modal p { color:var(--muted); font-size:13px; margin:0 0 24px; }
        .nn-close { background:none; border:0; padding:5px; color:var(--muted); cursor:pointer; }.nn-input { width:100%; box-sizing:border-box; border:1px solid var(--line); background:transparent; padding:14px; font:13px 'DM Sans',sans-serif; margin-bottom:10px; color:var(--ink); }.nn-input:focus { outline:2px solid #b66c4d; outline-offset:1px; }
        .nn-modal .nn-primary { width:100%; margin-top:5px; }
        @keyframes nn-arrive { from { opacity:0; transform:scale(1.04); } to { opacity:1; transform:scale(1); } }
        @keyframes nn-rise { from { opacity:0; transform:translateY(14px); } to { opacity:1; transform:translateY(0); } }
        @keyframes nn-fade { from { opacity:0; } to { opacity:1; } } @keyframes nn-bob { 50% { transform:translateY(4px); } }
        @media (min-width:700px) { .nn-shell { max-width:480px; margin:0 auto; box-shadow:0 0 50px rgba(39,35,30,.16); } .nn-hero { height:850px; } }
        @media (min-width:768px) {
          .nn-shell { max-width:none; margin:0; box-shadow:none; }
          .nn-hero { height:800px; min-height:800px; max-height:none; }
          .nn-hero img { object-position:center center; }
          .nn-hero:after { background:linear-gradient(180deg,rgba(19,15,11,.42) 0%,rgba(19,15,11,.02) 25%,rgba(19,15,11,.16) 65%,rgba(19,15,11,.36) 100%); }
          .nn-topbar { padding:34px 54px; }
          .nn-mark { font-size:21px; letter-spacing:.06em; text-shadow:0 1px 12px rgba(19,15,11,.35); }
          .nn-mark span { font-size:10px; margin-top:7px; letter-spacing:.22em; }
          .nn-login { font-size:11px; letter-spacing:.19em; text-shadow:0 1px 10px rgba(19,15,11,.35); }
          .nn-hero-copy { left:50%; right:auto; top:47px; bottom:auto; width:326px; max-width:none; margin-left:-163px; padding:18px 17px 19px; text-align:center; background:radial-gradient(ellipse at center,rgba(39,27,18,.34),rgba(39,27,18,0) 74%); }
          .nn-kicker { font-size:10px; margin-bottom:14px; white-space:nowrap; }
          .nn-title { font-size:clamp(54px,5vw,66px); line-height:.86; max-width:326px; margin:0 auto 17px; }
          .nn-subtitle { font-size:13px; max-width:260px; margin:0 auto 20px; }
          .nn-primary { min-height:54px; padding:0 21px 0 24px; }
          .nn-scroll { right:64px; bottom:74px; }
          .nn-intro { padding-left:64px; padding-right:64px; }
          .nn-quote,.nn-end { padding-left:64px; padding-right:64px; }
        }
        @media (prefers-reduced-motion:reduce) { .nn-hero img,.nn-topbar,.nn-hero-copy,.nn-toast,.nn-modal,.nn-modal-backdrop { animation:none; } .nn-scroll svg { animation:none; } }
      `}</style>
      <section className="nn-hero" aria-label="North + Neighbor introduction">
        <img src="/__mockup/images/north-neighbor-homepage-hero.png" alt="Warm living room with fireplace, built-in shelves, and deep seating" />
        <header className="nn-topbar">
          <a className="nn-mark" href="#top" aria-label="North and Neighbor home">NORTH +<span>NEIGHBOR</span></a>
          <button className="nn-login" onClick={() => setLoginOpen(true)}>LOG IN</button>
        </header>
        <div className="nn-hero-copy" id="top">
          <p className="nn-kicker">Rooms with a point of view</p>
          <h1 className="nn-title">Make room<br /><em>for living.</em></h1>
          <p className="nn-subtitle">A considered way to make your home feel more like the place you already love being.</p>
          <button className="nn-primary" onClick={startDesign}>DESIGN MY SPACE <ArrowUpRight size={15} strokeWidth={1.7} /></button>
        </div>
        <div className="nn-scroll" aria-hidden="true"><span>SCROLL TO SETTLE IN</span><ArrowDown size={13} /></div>
      </section>
      <section className="nn-intro" id="how-it-works">
        <p className="nn-intro-label">A different kind of design tool</p>
        <h2>Beautiful is good.<br /><em>Livable is everything.</em></h2>
        <p>North + Neighbor brings your real room, your real routines, and a catalog of pieces worth keeping together in one quiet place.</p>
        <div className="nn-rule" />
        <div className="nn-feature"><span className="nn-feature-num">01</span><div><h3>Start with your room</h3><p>Upload a photo. Keep the quirks that make it yours.</p></div></div>
        <div className="nn-feature"><span className="nn-feature-num">02</span><div><h3>Find the feeling</h3><p>Explore grounded directions shaped around how you live.</p></div></div>
        <div className="nn-feature"><span className="nn-feature-num">03</span><div><h3>Keep what works</h3><p>Shop a thoughtful edit, with the why behind every piece.</p></div></div>
      </section>
      <section className="nn-quote"><blockquote>“The best rooms don’t ask you to be careful. They invite you to stay awhile.”</blockquote><cite>North + Neighbor journal</cite></section>
      <section className="nn-end"><h2>Your home,<br /><em>well considered.</em></h2><p>Come as you are. Leave with a room that knows what to do with you.</p><a className="nn-text-link" href="#top" onClick={(event) => { event.preventDefault(); startDesign(); }}>BEGIN WITH YOUR ROOM <ChevronRight size={15} /></a></section>
      {saved && <div className="nn-toast" role="status"><Check size={16} /> Your room is ready for its first point of view.<button onClick={() => setSaved(false)} aria-label="Dismiss"><X size={16} /></button></div>}
      {loginOpen && <div className="nn-modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setLoginOpen(false); }}><div className="nn-modal" role="dialog" aria-modal="true" aria-labelledby="login-title"><div className="nn-modal-head"><div><h2 id="login-title">Welcome back.</h2><p>Pick up where you left off.</p></div><button className="nn-close" onClick={() => setLoginOpen(false)} aria-label="Close login"><X size={19} /></button></div><input className="nn-input" type="email" aria-label="Email address" placeholder="Email address" /><button className="nn-primary" onClick={() => setLoginOpen(false)}>CONTINUE <ArrowUpRight size={15} /></button></div></div>}
    </main>
  );
}