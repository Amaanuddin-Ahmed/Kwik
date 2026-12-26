import React, {useEffect,useRef,useState} from 'react';

type Detector = {detect(video:HTMLVideoElement):Promise<{rawValue:string}[]>};
type DetectWindow = Window & {BarcodeDetector?: new(options:{formats:string[]})=>Detector};

export function GateCamera({onRead}:{onRead:(text:string)=>void}) {
  const [enabled,setEnabled]=useState(false);
  const [error,setError]=useState('');
  const video=useRef<HTMLVideoElement>(null);
  const reader=useRef(onRead);
  reader.current=onRead;
  useEffect(()=>{
    if(!enabled) return;
    let disposed=false, timer=0;
    let camera:MediaStream|undefined;
    const close=()=>{setEnabled(false);camera?.getTracks().forEach(t=>t.stop());};
    const hide=()=>{if(document.hidden)close();};
    document.addEventListener('visibilitychange',hide);
    async function start() {
      const preview=video.current!;
      camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(disposed) {camera.getTracks().forEach(t=>t.stop());return;}
      preview.srcObject=camera;
      await preview.play();
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
      const Native=(window as DetectWindow).BarcodeDetector;
      let detector:Detector|undefined;
      try {if(Native) detector=new Native({formats:['qr_code']});}catch {detector=undefined;}
      async function frame() {
        if(disposed) return;
        try {
          let values:string[]=[];
          if(detector) {
            try {values=(await detector.detect(preview)).map(d=>d.rawValue);}
            catch {detector=undefined;}
          } else if(preview.videoWidth) {
            const decode=(await import('jsqr')).default;
            const width=canvas.width=Math.min(800,preview.videoWidth);
            const height=canvas.height=Math.round(preview.videoHeight*width/preview.videoWidth);
            ctx.drawImage(preview,0,0,width,height);
            const pixels=ctx.getImageData(0,0,width,height);
            const one=decode(pixels.data,width,height);
            if(one) {
              values.push(one.data);
              const l=one.location;
              ctx.fillStyle='#fff';
              ctx.beginPath();
              for(const corner of [l.topLeftCorner,l.topRightCorner,l.bottomRightCorner,l.bottomLeftCorner])ctx.lineTo(corner.x,corner.y);
              ctx.fill();
              const other=decode(ctx.getImageData(0,0,width,height).data,width,height);
              if(other) values.push(other.data);
            }
          }
          if(disposed || document.hidden) return;
          if(values.length>1) setError('Several codes are visible. Centre one pass.');
          else if(values.length===1) {
            setError('');close();reader.current(values[0]!);return;
          }
          timer=window.setTimeout(()=>void frame(),220);
        } catch {if(!disposed){close();setError('Cannot decode this frame. Use the scanner input or the staffed desk.');}}
      }
      void frame();
    }
    void start().catch(()=>{if(!disposed){close();setError('Camera unavailable. Check browser permissions, connect a reader or use the staffed desk.');}});
    return ()=>{disposed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',hide);camera?.getTracks().forEach(t=>t.stop());};
  },[enabled]);
  return <div className="stack-8">
    {enabled && <video muted playsInline ref={video} style={{width:'100%',maxHeight:360}} aria-label="Centre one pass in the frame"/>}
    {!!error && <p role="alert">{error}</p>}
    <button type="button" className="btn btn-secondary" onClick={()=>{setError('');setEnabled(!enabled);}}>{enabled?'Stop camera':'Scan with camera'}</button>
  </div>;
}
