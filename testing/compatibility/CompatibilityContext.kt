package controller.plus
import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import java.lang.reflect.Proxy

class CompatibilityContext:ContextWrapper(null){
  private val files=mutableMapOf<String,SharedPreferences>()
  override fun getSharedPreferences(name:String,mode:Int):SharedPreferences=files.getOrPut(name){
    val values=mutableMapOf<String,Any?>()
    val editor=Proxy.newProxyInstance(javaClass.classLoader,arrayOf(SharedPreferences.Editor::class.java)){proxy,method,args->
      when(method.name){"remove"->{values.remove(args!![0]);proxy};"clear"->{values.clear();proxy};"commit"->true;"apply"->null;else->{if(method.name.startsWith("put"))values[args!![0] as String]=args[1];proxy}}
    } as SharedPreferences.Editor
    Proxy.newProxyInstance(javaClass.classLoader,arrayOf(SharedPreferences::class.java)){_,method,args->when(method.name){"edit"->editor;"getAll"->values;"contains"->values.containsKey(args!![0]);else->values[args!![0]]?:args[1]}} as SharedPreferences
  }
  fun computers():ComputerStore{val secrets=object:SeatStore(this){val values=mutableMapOf<String,String>();override fun read(id:String)=values[id];override fun write(id:String,value:String?){if(value==null)values.remove(id)else values[id]=value}};return ComputerStore(this,secrets,secrets)}
}
