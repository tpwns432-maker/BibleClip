package com.bibleclip.app

import android.app.Activity
import android.webkit.WebView

/**
 * 판(flavor)마다 다른 부분을 MainActivity 에 꽂는 자리.
 * standard(보통 BibleClip)는 더할 것이 없다. board(전자 칠판판)는 src/board 의 같은 이름 객체가
 * 마이크를 계속 여는 "듣기"를 붙인다.
 */
object Edition {
    /** web/index.html 끝에 더 넣을 스크립트 (assets 기준 경로) */
    val extraScripts: List<String> = emptyList()

    /** WebView 를 만든 직후, 페이지를 읽기 전에 부른다 (JS 인터페이스를 붙일 수 있게) */
    fun attach(activity: Activity, web: WebView) {}

    fun detach(activity: Activity) {}

    /** 권한 요청 결과를 처리했으면 true */
    fun onRequestPermissionsResult(activity: Activity, requestCode: Int, grantResults: IntArray): Boolean = false
}
