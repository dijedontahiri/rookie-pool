import {useEffect,useState} from 'react'
export function PairCode({ url,alt="Scan to pair a phone on this Wi-Fi" }: { url:string;alt?:string }) {
  const [image, setImage] = useState('')
  useEffect(() => {
    let live = true
    void import('qrcode-generator').then(({ default: qr }) => {
      const symbol = qr(0, 'M')
      symbol.addData(url)
      symbol.make()
      if (live) setImage(symbol.createDataURL(7, 28))
    })
    return () => {
      live = false
    }
  }, [url])
  return image ? (
    <img
      className="pair-code"
      src={image}
      alt={alt}
    />
  ) : (
    <div className="pair-placeholder" />
  )
}
