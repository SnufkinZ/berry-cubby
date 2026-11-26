// Run from app/ with Metro serving the development route on port 8085.
const { chromium } = require('playwright-core');
const { PNG } = require('pngjs');
const fs = require('node:fs');
const path = require('node:path');
const captureFps = require('./captureFps.cjs');
const out = path.resolve('../local_notes/pixel_test/shader-spike');
const modes = ['Continuous', 'Per block', 'Per block, stepped'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function variation(png) {
  const cell = png.width / 106;
  if (!Number.isInteger(cell) || png.height !== 96 * cell) throw Error('Unexpected scene size');
  let nonuniform = 0;
  for (let y = 0; y < 96; y++) for (let x = 0; x < 106; x++) {
    // Native glyphs sit above the canvas and intentionally have sub-cell detail.
    if ((x >= 10 && x < 36 && y >= 35 && y < 47) || (x >= 41 && x < 57 && y >= 39 && y < 45)) continue;
    const first = (y * cell * png.width + x * cell) * 4;
    let differs = false;
    for (let dy = 0; dy < cell && !differs; dy++) for (let dx = 0; dx < cell; dx++) {
      const i = first + (dy * png.width + dx) * 4;
      if ([0,1,2].some(k => png.data[i+k] !== png.data[first+k])) { differs = true; break; }
    }
    if (differs) nonuniform++;
  }
  return nonuniform;
}

async function sheet(browser, title, file, cells, crop) {
  const tiles = cells.map(buffer => {
    if (!crop) return buffer;
    const src = PNG.sync.read(buffer);
    const [x,y,w,h] = crop;
    const dest = new PNG({width:w,height:h});
    PNG.bitblt(src,dest,x,y,w,h,0,0);
    return PNG.sync.write(dest);
  });
  const {width,height} = PNG.sync.read(tiles[0]);
  const page = await browser.newPage({viewport:{width:Math.max(width,160)*3+80,height:height*2+210},deviceScaleFactor:1});
  try {
    await page.setContent('<style>*{box-sizing:border-box}body{margin:0;background:#231e23;color:#f3e8dd;font:16px Segoe UI,sans-serif}main{display:table;padding:16px}h1{font-size:20px;margin:0 0 10px}section{display:grid;grid-template-columns:repeat(3,minmax(160px,auto));gap:8px}p{margin:8px 0}img{display:block}small{color:#e3cdbd}</style><main><h1>'+title+'</h1><section>'+
      tiles.map((b,i)=>'<div><p>'+(i%3===2?'Stepped · 4 levels':modes[i%3])+'<br><small>Marks '+(i<3?'on':'off')+'</small></p><img src="data:image/png;base64,'+b.toString('base64')+'"></div>').join('')+'</section></main>');
    await page.locator('main').screenshot({path:path.join(out,file+'.png')});
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless:true,args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling']});
  try {
    const page = await browser.newPage({viewport:{width:640,height:1100},deviceScaleFactor:2});
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    const scene = page.getByTestId('spike-scene');
    const button = name => page.getByRole('button',{name,exact:true});
    async function open(still) {
      await page.goto('http://localhost:8085/dev'+(still?'?stillWater=1':''),{waitUntil:'domcontentloaded'});
      await page.getByText('Shader',{exact:true}).first().click({timeout:90000});
      await scene.locator('canvas').waitFor({timeout:90000}); await sleep(550);
    }
    const snap = async () => {await sleep(160);return scene.screenshot()};
    const evidence={version:browser.version(),scenes:[],nonuniformCells:{},dragChanges:{}};
    await open(true);
    const scr=async (x,y)=>{const b=await page.getByTestId('lamp-drag').boundingBox();return [b.x+x*b.width/106,b.y+y*b.height/96]};
    async function drag(x,y,toX,toY) {
      await page.mouse.move(...await scr(x,y));await page.mouse.down();
      await page.mouse.move(...await scr(toX,toY),{steps:5});await page.mouse.up();
    }
    for(const mode of modes) {
      await button(mode).click();
      const first=PNG.sync.read(await snap());await drag(52,12,72,48);
      const moved=PNG.sync.read(await snap());
      const i=(48*6*moved.width+72*6)*4;
      evidence.dragChanges[mode]=moved.data[i]+moved.data[i+1]-first.data[i]-first.data[i+1];
      if(evidence.dragChanges[mode]<20)throw Error('Drag did not light target: '+mode);
      await drag(72,48,52,12);
    }
    async function slider(id,fraction) {
      const b=await page.getByTestId(id).boundingBox();
      await page.mouse.click(b.x+1+fraction*(b.width-2),b.y+b.height/2);
    }
    await slider('levels-slider',0);await page.getByText('Light levels · 3',{exact:true}).waitFor();
    const three=await snap();
    await slider('levels-slider',1);await page.getByText('Light levels · 8',{exact:true}).waitFor();
    if(three.equals(await snap())) throw Error('Level slider had no effect');
    await slider('levels-slider',0.2);await page.getByText('Light levels · 4',{exact:true}).waitFor();
    await button('Soft glow over blocks').click();
    evidence.nonuniformCells.soft=variation(PNG.sync.read(await snap()));
    await button('Soft glow over blocks').click();
    let marks=true, lamp=[52,12];
    for(const [id,title,time,newLamp] of [
      ['evening','Evening · pendant overhead',0.67,[52,12]],['night','Night · pendant overhead',1,[52,12]],
      ['evening-left','Evening · lamp left of the brass',0.67,[50,33]],['evening-right','Evening · lamp right of the brass',0.67,[74,49]],
      ['lamp-a','Night · lamp left of the brass',1,[50,33]],['lamp-b','Night · lamp right of the brass',1,[74,49]]]) {
      await slider('sky-slider',time);
      if(lamp[0]!==newLamp[0]) await drag(...lamp,...newLamp);
      lamp=newLamp;
      const panels=[];
      for(const painted of [true,false]) {
        if(marks!==painted){await button('Painted light marks').click();marks=painted;}
        for(const mode of modes) {
          await button(mode).click();
          const pic=await snap();
          const count=variation(PNG.sync.read(pic));
          evidence.nonuniformCells[[id,mode,painted].join('/')]=count;
          if(mode!=='Continuous' && count)throw Error('Uneven cells: '+id+' / '+mode+' / '+count);
          panels.push(pic);
        }
      }
      for(let i=0;i<3;i++)if(panels[i].equals(panels[i+3]))throw Error('Painted toggle had no effect');
      await sheet(browser,title,'round2-'+id,panels);
      if(id==='lamp-b'){
        await sheet(browser,'Brass rim · native pixels','round2-brass',panels,[55*6,40*6,16*6,12*6]);
        await sheet(browser,'Torn paper · native pixels','round2-paper',panels,[39*6,35*6,19*6,14*6]);
      }
    }
    if(!evidence.nonuniformCells.soft)throw Error('Soft overlay had no sub-cell variation');
    await open(false);
    for(const mode of modes) {
      await button(mode).click();await sleep(1100);
      const result=await captureFps(scene.locator('canvas'));
      evidence.scenes.push({mode,...result});console.log(mode,result.fps);
    }
    if(errors.length)throw Error(errors.join('\n'));
    fs.writeFileSync(path.join(out,'round2-chrome.json'),JSON.stringify(evidence,null,2));
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
