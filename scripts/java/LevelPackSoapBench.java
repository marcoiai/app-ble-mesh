import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;

/** LPXJ1 experimental fixed-token SOAP transport.
 * Byte-exact reconstruction. Versioned and incompatible with LPX1/LPX2.
 * ESC=0xFF; [FF FF] literal FF; [FF 00..FE] dictionary token.
 */
public final class LevelPackSoapBench {
  static final byte ESC=(byte)255;
  static final byte[] MAGIC={'L','P','X','J',1};
  static final String XSI=" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"";
  static final String XS=" xmlns:xs=\"http://www.w3.org/2001/XMLSchema\"";
  static final String P="<item"+XSI+XS+" xsi:type=\"xs:";
  static final String[] STR={
    P+"string\">",P+"long\">",P+"int\">",P+"decimal\">",P+"boolean\">",
    "<item"+XSI+" xsi:nil=\"true\"/>","</item>",
    "<ns2:DefaultListProcessosResult>","</ns2:DefaultListProcessosResult>"
  };
  static final byte[][] DICT=Arrays.stream(STR).map(s->s.getBytes(StandardCharsets.UTF_8)).toArray(byte[][]::new);

  public static byte[] encode(byte[] in) {
    ByteArrayOutputStream out=new ByteArrayOutputStream(Math.max(64,in.length/8));
    out.writeBytes(MAGIC);
    int raw=0;
    for(int i=0;i<in.length;) {
      int found=-1;
      if(in[i]=='<') for(int k=0;k<DICT.length;k++) {
        byte[] d=DICT[k];
        if(i+d.length>in.length)continue;
        int j=1;while(j<d.length&&in[i+j]==d[j])j++;
        if(j==d.length){found=k;break;}
      }
      if(found>=0||in[i]==ESC) {
        out.write(in,raw,i-raw);out.write(255);
        if(found>=0){out.write(found);i+=DICT[found].length;}
        else {out.write(255);i++;}
        raw=i;
      }else i++;
    }
    out.write(in,raw,in.length-raw);
    return out.toByteArray();
  }
  static void append(ByteArrayOutputStream out,byte[] b,int pos,int len,int max)throws IOException {
    if(len>max-out.size())throw new IOException("output exceeds limit");
    out.write(b,pos,len);
  }
  public static byte[] decode(byte[] in,int max)throws IOException {
    if(in.length<MAGIC.length)throw new IOException("truncated header");
    for(int i=0;i<MAGIC.length;i++)if(in[i]!=MAGIC[i])throw new IOException("wrong LPXJ version");
    ByteArrayOutputStream out=new ByteArrayOutputStream(Math.min(max,in.length*4));
    int start=MAGIC.length;
    for(int i=start;i<in.length;) {
      if(in[i]!=ESC){i++;continue;}
      append(out,in,start,i-start,max);
      if(++i>=in.length)throw new IOException("truncated token");
      int tag=in[i++]&255;
      if(tag==255)append(out,new byte[]{ESC},0,1,max);
      else {
        if(tag>=DICT.length)throw new IOException("unknown token");
        append(out,DICT[tag],0,DICT[tag].length,max);
      }
      start=i;
    }
    append(out,in,start,in.length-start,max);
    return out.toByteArray();
  }
  static byte[] gzip(byte[] b)throws IOException {
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    try(GZIPOutputStream z=new GZIPOutputStream(out)){z.write(b);}
    return out.toByteArray();
  }
  static byte[] gunzip(byte[] b,int max)throws IOException {
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    try(GZIPInputStream g=new GZIPInputStream(new ByteArrayInputStream(b))){
      byte[] buf=new byte[65536];int n;
      while((n=g.read(buf))!=-1)append(out,buf,0,n,max);
    }
    return out.toByteArray();
  }
  interface Task {byte[] run()throws Exception;}
  static double benchmark(Task t)throws Exception {
    for(int i=0;i<3;i++)t.run();
    double[] ms=new double[7];
    for(int i=0;i<7;i++){long start=System.nanoTime();t.run();ms[i]=(System.nanoTime()-start)/1e6;}
    Arrays.sort(ms);return ms[3];
  }
  static void row(String title,byte[] xml,byte[] packed,Task pack,Task unpack)throws Exception {
    System.out.printf("%-16s %12d %9.2f%% %11.2f %11.2f%n",title,packed.length,
      100.0*packed.length/xml.length,benchmark(pack),benchmark(unpack));
  }
  static void check(boolean cond,String msg){if(!cond)throw new AssertionError(msg);}
  public static void main(String[] args)throws Exception {
    if(args.length!=1)throw new IllegalArgumentException("usage: java LevelPackSoapBench local-response.xml");
    byte[] sample=("<root><![CDATA[<item>literal</item>]]><!-- comment -->"+
       "<item>hi</item>é🙌</root>").getBytes(StandardCharsets.UTF_8);
    check(Arrays.equals(sample,decode(encode(sample),sample.length)),"special roundtrip");
    byte[] raw={0,ESC,1,42,ESC,'<','/',(byte)195};
    check(Arrays.equals(raw,decode(encode(raw),raw.length)),"arbitrary binary roundtrip");
    byte[] bad=encode(sample);bad[0]^=1;
    try{decode(bad,sample.length);throw new AssertionError("accepted corrupted header");}
    catch(IOException expected){}
    byte[] xml=Files.readAllBytes(Path.of(args[0]));
    byte[] lp=encode(xml),gz=gzip(xml),lpgz=gzip(lp);
    check(Arrays.equals(xml,decode(lp,xml.length)),"LPXJ1 mismatch");
    check(Arrays.equals(xml,gunzip(gz,xml.length)),"GZIP mismatch");
    check(Arrays.equals(xml,decode(gunzip(lpgz,lp.length),xml.length)),"LPXJ1+GZIP mismatch");
    System.out.println("Java "+System.getProperty("java.version")+" | warmup 3 | median 7");
    System.out.printf("%-16s %12s %10s %11s %11s%n","Format","Bytes","vs XML","Encode ms","Decode ms");
    System.out.printf("%-16s %12d %9.2f%% %11.2f %11.2f%n","SOAP XML",xml.length,100.0,0.0,0.0);
    row("GZIP",xml,gz,()->gzip(xml),()->gunzip(gz,xml.length));
    row("LPXJ1",xml,lp,()->encode(xml),()->decode(lp,xml.length));
    row("LPXJ1 + GZIP",xml,lpgz,()->gzip(encode(xml)),()->decode(gunzip(lpgz,lp.length),xml.length));
    System.out.println("byte-exact roundtrip PASS; invalid header rejected");
    System.out.println("Never commit real NOVVS payloads. Single-machine JVM microbenchmark only.");
  }
}
